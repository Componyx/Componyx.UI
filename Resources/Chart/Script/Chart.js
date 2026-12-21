/*! Componyx.UI | (c) E.H. Daanen / Componyx | BUSL-1.1 | componyx.com/license */
(function ()
{
    /**
    * Chart class. Renders datasets as bars, lines or areas on shared axes.
    * @class
    * @memberof componyx.UI
    * @augments componyx.UI.base.WebComponent
    * @mixes componyx.UI.base.methods
    * @param {String} id The id of the component.
    * @param {Object|HTMLElement} properties The properties used to initialize the component or the container element.
    * @returns {componyx.UI.Chart} An instance of the component.
    */
    class Chart extends componyx.UI.base.WebComponent
    {
        #plot;
        #tooltipManager;
        #axisMin = 0; // the bottom of the value axis, 0 or a negative value
        #axisMax = 0; // the top of the value axis
        #positions = new Map(); // the last height (or width) per bar, kept between renders so a bar can animate from its old size
        #dotPositions = new Map(); // the last top per dot, kept between renders so a dot can move from its old position
        #linePaths = new Map(); // the last path per line or area dataset, to see if the lines changed
        #positionCategories = null; // the categories the positions belong to
        #linesElement = null; // the SVG with the lines and areas of the current render
        #linesChanged = false; // a value indicating whether a line or area changed in the current render, so the lines fade in
        #animations = []; // the functions that give the bars and dots their new position in #startAnimations
        #itemElements = new Map(); // the bars and dots of the current render, by item key
        #hoveredItemKey = null;

        /**
        * Internal CSS class name constants.
        * You can override any of these classes on the Component instance by defining a property named
        * `cssClass<Key>` where <Key> is the PascalCase key from this object.
        * @constant
        * @type {Readonly<Object<string, string>>}
        */
        classOption =
            {
                HORIZONTAL: 'horizontal',
                PLOT: 'plot',
                SLOT: 'slot',
                BAR: 'bar',
                LINES: 'lines',
                LINE: 'line',
                AREA: 'area',
                DOT: 'dot',
                NEGATIVE: 'negative',
                GAP: 'gap',
                FADE_IN: 'fade-in',
                GRID_LINE: 'grid-line',
                AXIS: 'axis',
                AXIS_LABEL: 'axis-label',
                LABELS: 'labels',
                LABEL: 'label',
                LEGEND: 'legend',
                LEGEND_ITEM: 'legend-item',
                LEGEND_ITEM_COLOR: 'legend-item-color'
            };

        constructor(id, properties)
        {
            super(id, properties);

            /**
             * Gets or sets the orientation (VERTICAL or HORIZONTAL). Lines and areas are only drawn in VERTICAL orientation.
             * @type {componyx.UI.Chart.OrientationOption}
             */
            this.orientation = Chart.OrientationOption.VERTICAL;

            /**
             * Gets or sets the category labels, one per value in each dataset.
             * @type {String[]}
             */
            this.categories = [];

            /**
             * Gets or sets the list of datasets, each a set of values drawn as bars, a line or an area.
             * @type {componyx.UI.Chart.Dataset[]}
             */
            this.datasets = [];

            /**
             * Gets or sets the top of the value axis. When not set, the top and bottom are calculated from the values and rounded to a readable step.
             * @type {Number}
             */
            this.maxValue = null;

            /**
             * Gets or sets the bottom of the value axis, e.g. -500. Only used together with maxValue; defaults to 0 then.
             * @type {Number}
             */
            this.minValue = null;

            /**
             * Gets or sets the number of steps on the value axis. Exact when maxValue is set. When maxValue isn't set it's a target:
             * the step size is rounded to a readable number (1, 2 or 5 with zeros or decimals), so the actual number of steps can differ.
             * @type {Number}
             */
            this.tickCount = 5;

            /**
             * Gets or sets a value indicating whether the legend is displayed.
             * @type {Boolean}
             */
            this.showLegend = true;

            /**
             * Gets or sets a value indicating whether bars and dots animate to their new position: from zero on the first render and from their previous position on every next render.
             * Bars and dots that keep their position don't move. Lines and areas that changed fade in after the bars and dots have moved.
             * The duration is set with the CSS variable --chart-animation-duration.
             * @type {Boolean}
             */
            this.animate = true;

            /**
             * Gets or sets the base HEX or RGB color used for datasets without a specified color. The colors are generated by shifting the hue of the base color.
             * When not set, the CSS variable --chart-base-color is used, which the default theme sets. Set this property to use a different color for a single chart.
             * @type {String}
             */
            this.baseColor = null;

            /**
             * Gets or sets the id of the component from which the settings are cloned for the tooltip manager used by the Chart component.
             * @type {string}
             */
            this.tooltipManagerId = null;

            /**
            * @class
            * @augments componyx.UI.base.Events
            * @memberof componyx.UI.Chart
            * @property {componyx.UI.base.Event} onItemEnter - Fires when the pointer enters a bar or dot. @see {@link componyx.UI.Chart.ChartEventArgs}
            * @property {componyx.UI.base.Event} onItemLeave - Fires when the pointer leaves a bar or dot. @see {@link componyx.UI.Chart.ChartEventArgs}
            * @property {componyx.UI.base.Event} onItemClick - Fires when a bar or dot is clicked. @see {@link componyx.UI.Chart.ChartEventArgs}
            * @see {@link componyx.UI.base.Events}
            */
            function ChartEvents(events)
            {
                Object.assign(this, events);

                this.onItemEnter = $base.static.createEvent('onItemEnter');
                this.onItemLeave = $base.static.createEvent('onItemLeave');
                this.onItemClick = $base.static.createEvent('onItemClick');
            }
            /**
             * Chart events
             * @type {componyx.UI.Chart.ChartEvents}
             */
            this.events = new ChartEvents(this.events);

            /**
            * @typedef {Object} componyx.UI.Chart.ChartEventArgs
            * @property {componyx.UI.Chart} Chart - The Chart instance.
            * @property {Object} eventArgs - The event object containing more detailed information about the event.
            * @property {componyx.UI.Chart.Dataset} eventArgs.dataset - The dataset of the item.
            * @property {Number} eventArgs.index - The category index of the item.
            * @property {String} eventArgs.category - The category label of the item.
            * @property {Number} eventArgs.value - The value of the item.
            * @property {Event} eventArgs.event - The original event object.
            */
        }

        /**
        * Renders the component.
        */
        render()
        {
            if (this.renderState != $base.static.RenderState.RENDERING)
            {
                super.render(this.#preRender, 'chart', true);
                return;
            }

            // render logic after loading resources
            this.#draw();
            this.renderChildren();
        }

        /**
        * Destroys the component.
        * @param {Boolean} keepEvents A value indicating if component events should be kept.
        * @param {Boolean} removeElement=true A value indicating if the corresponding HTML Element should be removed.
        * @see {@link componyx.UI.base.methods#destroy}
        * @function
        */
        destroy(keepEvents, removeElement = true)
        {
            this.#plot = null;
            this.#tooltipManager = null;
            this.#linesElement = null;
            this.#itemElements = new Map();

            if (removeElement) // a real destroy; a re-render calls destroy(true, false) and must keep the positions and hovered item
            {
                this.#positions = new Map();
                this.#dotPositions = new Map();
                this.#linePaths = new Map();
                this.#positionCategories = null;
                this.#hoveredItemKey = null;
            }

            super.destroy(keepEvents, removeElement);
        }

        /**
        * Executes the post render procedure, shows the tooltip again when the pointer was on an item before the re-render and starts the animations.
        * @function
        * @protected
        */
        postRender()
        {
            super.postRender();
            this.#restoreTooltip();
            this.#startAnimations();
        }

        #preRender()
        {
            return ['Chart', ['TooltipManager']];
        }

        #draw()
        {
            const isVertical = (this.orientation !== Chart.OrientationOption.HORIZONTAL),
                values = this.datasets.flatMap(dataset => dataset.values),
                largestValue = Math.max(0, ...values), // the 0 keeps 0 on the axis, so bars always have a 0 line to start from
                smallestValue = Math.min(0, ...values), // 0, or the most negative value
                range = largestValue - smallestValue; // the distance the axis must cover: -100 to 1400 is 1500

            let step;

            if (this.maxValue != null) // set by the developer: exactly tickCount steps, like the slider
            {
                this.#axisMin = this.minValue ?? 0;
                this.#axisMax = this.maxValue;
                step = (this.#axisMax - this.#axisMin) / this.tickCount; // -500 to 500 with 4 steps: 1000 / 4 = 250
            }
            else if (range === 0) // all values are 0: an axis 0, 1, 2 ... tickCount instead of an empty one
            {
                this.#axisMin = 0;
                this.#axisMax = this.tickCount;
                step = 1;
            }
            else
            {
                step = this.#getAxisStep(range);

                // Round the bottom down and the top up to a whole number of steps, so both are readable numbers.
                // toPrecision: 0.14 / 0.02 gives 7.000000000000001, which would round up to 8.
                const stepsBelowZero = Math.floor(parseFloat((smallestValue / step).toPrecision(10))), // -100 / 500 = -0.2, rounded down to -1 step
                    stepsAboveZero = Math.ceil(parseFloat((largestValue / step).toPrecision(10))); // 1400 / 500 = 2.8, rounded up to 3 steps

                this.#axisMin = parseFloat((stepsBelowZero * step).toPrecision(10)); // -1 * 500 = -500
                this.#axisMax = parseFloat((stepsAboveZero * step).toPrecision(10)); // 3 * 500 = 1500
            }

            this.classList.toggle(this.getCssClass(this.classOption.HORIZONTAL), !isVertical);

            this.#tooltipManager = this.#createTooltipManager(this, this.id + '_TooltipManager', this.tooltipManagerId);
            this.#generateDatasetColors();

            const categories = JSON.stringify(this.categories);

            if (categories !== this.#positionCategories) // other categories: the old positions mean nothing anymore, so the bars grow and the dots rise from zero
            {
                this.#positions = new Map();
                this.#dotPositions = new Map();
                this.#positionCategories = categories;
            }

            const axis = $lib.element({ container: this, attrs: { class: this.getCssClass(this.classOption.AXIS) } });
            this.#plot = $lib.element({ container: this, attrs: { class: this.getCssClass(this.classOption.PLOT) } });

            this.#createGrid(axis, step, isVertical);
            this.#createBars(isVertical);

            if (isVertical)
                this.#createLines();

            this.#createLabels();

            if (this.showLegend)
                this.#createLegend();
        }

        /**
         * Gets a readable step size for the value axis, so it shows e.g. 0, 5, 10, 15 instead of 0, 4.4, 8.8, 13.2.
         * Readable steps are 1, 2 or 5 with zeros or decimals added: ... 0.5, 1, 2, 5, 10, 20, 50, 100, 200 ...
         * The range (largest minus smallest value) divided by tickCount gives the step we'd like, which is then rounded to the closest readable step.
         * Examples with tickCount 5: range 22 gives step 5, range 1300 gives step 200.
         * @private
         */
        #getAxisStep(range)
        {
            const roughStep = range / this.tickCount; // the step we'd like: 22 / 5 = 4.4, but 4.4 makes an unreadable axis
            let magnitude = 1;

            // Make magnitude the largest 1, 10, 100 ... (or 0.1, 0.01 ...) that fits inside roughStep: 4.4 → 1, 50 → 10, 0.44 → 0.1

            while (magnitude * 10 <= roughStep) // the next size up still fits: go up (50: 1 → 10, stops because 100 doesn't fit)
                magnitude *= 10;

            while (magnitude > roughStep) // doesn't fit: go down (0.44: 1 → 0.1)
                magnitude /= 10;

            const fraction = roughStep / magnitude; // always between 1 and 10: 50 / 10 = 5

            // Round the fraction to the closest of 1, 2, 5 or 10. The limits lie roughly halfway between them.

            if (fraction < 1.5)
                return magnitude; // 120: 1.2 → 100

            if (fraction < 3)
                return 2 * magnitude; // 260: 2.6 → 200

            if (fraction < 7)
                return 5 * magnitude; // 50: 5 → 50

            return 10 * magnitude; // 80: 8 → 100
        }

        /**
         * Gets the position of a value on the axis as a percentage from the bottom (or left): the bottom of the axis is 0%, the top is 100%.
         * @private
         */
        #getPercentage(value)
        {
            return (value - this.#axisMin) / (this.#axisMax - this.#axisMin) * 100; // how far the value is above the bottom, divided by the full height: axis -500 to 1500, value 0 is 500 / 2000 = 25%
        }

        /**
         * Creates a grid line and an axis number for every step, from the bottom of the axis up to the top.
         * @private
         */
        #createGrid(axis, step, isVertical)
        {
            const stepCount = Math.round((this.#axisMax - this.#axisMin) / step); // -500 to 1500 in steps of 500: 2000 / 500 = 4 steps; round because 1.4 / 0.2 gives 6.999999999999999

            for (let tick = 0; tick <= stepCount; tick++)
            {
                const value = parseFloat((this.#axisMin + step * tick).toPrecision(10)), // start at the bottom and add a step each time: -500, 0, 500 ... toPrecision avoids 0.30000000000000004
                    position = `${tick / stepCount * 100}%`,
                    line = $lib.element({ container: this.#plot, attrs: { class: this.getCssClass(this.classOption.GRID_LINE) } }),
                    label = $lib.element({ tag: 'span', container: axis, attrs: { class: this.getCssClass(this.classOption.AXIS_LABEL) } });

                line.style[isVertical ? 'bottom' : 'left'] = position;
                label.style[isVertical ? 'bottom' : 'left'] = position;
                label.innerText = value;
            }
        }

        /**
         * Creates the bars. Every bar starts at the 0 line: a positive value goes up from it, a negative value goes down.
         * A null value (no data) gets an invisible placeholder instead of a bar, so the other bars in the slot keep their width and position.
         * @private
         */
        #createBars(isVertical)
        {
            const barDatasets = this.datasets.filter(dataset => dataset.type === Chart.DatasetTypeOption.BAR),
                zeroPos = this.#getPercentage(0); // where the 0 line is: 0% when the axis starts at 0, higher with negative values

            this.categories.forEach((category, index) =>
            {
                const slot = $lib.element({ container: this.#plot, attrs: { class: this.getCssClass(this.classOption.SLOT) } });

                barDatasets.forEach(dataset =>
                {
                    const value = dataset.values[index],
                        key = this.#getItemKey(dataset, index);

                    if (value === null) // no data: a hidden placeholder takes the place of the bar
                    {
                        $lib.element({ container: slot, attrs: { class: `${this.getCssClass(this.classOption.BAR)} ${this.getCssClass(this.classOption.GAP)}` } }); // no events or tooltip, the CSS hides it
                        this.#positions.delete(key); // when the value comes back, the bar grows from the 0 line instead of from its old size
                        return;
                    }

                    const bar = this.#createItemElement(slot, this.classOption.BAR, dataset, index),
                        position = this.#getPercentage(value),
                        start = Math.min(zeroPos, position), // the low end of the bar: the 0 line for a positive value, the value itself for a negative one
                        size = Math.abs(position - zeroPos); // the length of the bar: the distance between the value and the 0 line

                    bar.classList.toggle(this.getCssClass(this.classOption.NEGATIVE), value < 0); // the CSS flips the rounded corners and gradient
                    this.#setBarPosition(bar, isVertical, key, start, size, zeroPos);

                    if (dataset.endColor)
                        bar.style.setProperty('--end-color', dataset.endColor); // the CSS draws a gradient from --color to --end-color
                });
            });
        }

        /**
         * Sets the start and size of a bar as percentages. With animate on, the bar first gets its previous start and size
         * (or no size at the 0 line when it has none) and the new ones are set later in #startAnimations, so the CSS transition has a start and an end.
         * @private
         */
        #setBarPosition(bar, isVertical, key, start, size, zeroPos)
        {
            const previous = this.#positions.get(key) ?? { start: zeroPos, size: 0 }; // no previous position: grow from the 0 line

            this.#positions.set(key, { start, size });

            if (!this.animate)
            {
                this.#applyBarPosition(bar, isVertical, start, size);
                return;
            }

            this.#applyBarPosition(bar, isVertical, previous.start, previous.size);
            this.#animations.push(() => { this.#applyBarPosition(bar, isVertical, start, size); });
        }

        /**
         * Places a bar: start is how far its low end is from the bottom (or left), size is its height (or width), both in percentages of the plot.
         * @private
         */
        #applyBarPosition(bar, isVertical, start, size)
        {
            bar.style[isVertical ? 'bottom' : 'left'] = `${start}%`;
            bar.style[isVertical ? 'height' : 'width'] = `${size}%`;
        }

        /**
         * Starts the animations: gives every bar and dot its new position and fades in the lines and areas when they changed.
         * A bar or dot that didn't change gets the same position again, so it doesn't move.
         * @private
         */
        #startAnimations()
        {
            if (!this.animate)
                return;

            if (this.#linesChanged)
                this.#linesElement.classList.add(this.getCssClass(this.classOption.FADE_IN)); // the CSS waits until the bars and dots have moved, then fades the lines in

            if (this.#animations.length === 0)
                return;

            this.#plot.offsetHeight; // reading a layout value makes the browser apply the start positions first, otherwise it only sees the new ones and there's nothing to animate

            this.#animations.forEach(apply => apply());
            this.#animations = [];
        }

        /**
         * Gets the key of a value: the dataset id (or its position in the list when it has no id) and the category index.
         * @private
         */
        #getItemKey(dataset, index)
        {
            return `${dataset.id ?? this.datasets.indexOf(dataset)}_${index}`;
        }

        /**
         * Draws the line and area datasets in an SVG laid over the plot. The SVG uses a 0-100 coordinate system that stretches with the plot,
         * so the points use the same percentages as the bars: the center of each category slot and the value as a percentage of the axis.
         * A null value (no data) leaves a gap: the line and area are drawn per segment of values without gaps.
         * With animate on, the dots move like the bars and the lines and areas fade in afterwards when they changed.
         * @private
         */
        #createLines()
        {
            const datasets = this.datasets.filter(dataset => dataset.type === Chart.DatasetTypeOption.LINE || dataset.type === Chart.DatasetTypeOption.AREA),
                count = this.categories.length,
                zeroY = 100 - this.#getPercentage(0); // the 0 line in SVG coordinates, where an area closes; 100 (the bottom) when the axis starts at 0

            this.#linesElement = null;
            this.#linesChanged = false;

            if (datasets.length === 0)
                return;

            const svg = this.#createSvgElement('svg', this.#plot, { class: this.getCssClass(this.classOption.LINES), viewBox: '0 0 100 100', preserveAspectRatio: 'none' });

            this.#linesElement = svg;

            datasets.forEach(dataset =>
            {
                const segments = this.#getLineSegments(dataset, count),
                    pathKey = `${dataset.id ?? this.datasets.indexOf(dataset)}_${dataset.type}`;

                dataset.values.forEach((value, index) =>
                {
                    if (value === null) // no data: when the value comes back, its dot rises from the 0 line instead of from its old position
                        this.#dotPositions.delete(this.#getItemKey(dataset, index));
                });

                if (segments.length === 0) // only null values: nothing to draw
                {
                    this.#linePaths.delete(pathKey);
                    return;
                }

                const lines = segments.map(points => points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ')), // M: move to the first point of a segment, L: line to the next; the move to the next segment leaves the gap open
                    line = lines.join(' ');

                if (this.#linePaths.get(pathKey) !== line) // a new or changed line, so the lines fade in
                    this.#linesChanged = true;

                this.#linePaths.set(pathKey, line);

                if (dataset.type === Chart.DatasetTypeOption.AREA)
                {
                    const area = segments.map((points, index) => `${lines[index]} L ${points[points.length - 1].x} ${zeroY} L ${points[0].x} ${zeroY} Z`).join(' '); // every segment closes on its own: down (or up) to the 0 line, back along it, close; values below 0 fill up to the 0 line

                    this.#createSvgElement('path', svg, { class: this.#getItemCssClass(this.classOption.AREA, dataset), d: area, style: `--color: ${dataset.color}` });
                }

                this.#createSvgElement('path', svg, { class: this.#getItemCssClass(this.classOption.LINE, dataset), d: line, 'vector-effect': 'non-scaling-stroke', style: `--color: ${dataset.color}` }); // keeps the line width when the SVG stretches

                if (dataset.showDots === false)
                    return;

                segments.forEach(points =>
                {
                    points.forEach(point =>
                    {
                        const dot = this.#createItemElement(this.#plot, this.classOption.DOT, dataset, point.index); // a div, an SVG circle would stretch into an ellipse

                        dot.style.left = `${point.x}%`;
                        this.#setDotPosition(dot, this.#getItemKey(dataset, point.index), point.y, zeroY);
                    });
                });
            });

            if (this.animate && this.#linesChanged)
                svg.style.opacity = 0; // hidden until #startAnimations starts the fade in, the CSS animation then sets the opacity
        }

        /**
         * Sets the top of a dot as a percentage. With animate on, the dot first gets its previous top (or the 0 line when it has none)
         * and the new one is set later in #startAnimations, like the bars.
         * @private
         */
        #setDotPosition(dot, key, top, zeroY)
        {
            const previous = this.#dotPositions.get(key) ?? zeroY; // no previous position: rise from the 0 line

            this.#dotPositions.set(key, top);

            if (!this.animate)
            {
                dot.style.top = `${top}%`;
                return;
            }

            dot.style.top = `${previous}%`;
            this.#animations.push(() => { dot.style.top = `${top}%`; });
        }

        /**
         * Splits the values of a line or area into segments without gaps: a null value (no data) ends the current segment.
         * [300, null, 250, 400] gives two segments: one with the point of 300 and one with the points of 250 and 400.
         * Each point has its category index and its x and y in SVG coordinates.
         * @private
         */
        #getLineSegments(dataset, count)
        {
            const segments = [];
            let segment = [];

            dataset.values.forEach((value, index) =>
            {
                if (value === null) // a gap: close the current segment, the next value starts a new one
                {
                    if (segment.length > 0)
                        segments.push(segment);

                    segment = [];
                    return;
                }

                segment.push({ index, x: (index + 0.5) / count * 100, y: 100 - this.#getPercentage(value) }); // SVG y runs downwards: 25% from the bottom is 75 from the top
            });

            if (segment.length > 0)
                segments.push(segment);

            return segments;
        }

        /**
         * Creates a bar or dot for one value. Its color is set as the CSS variable --color, so the stylesheet decides how it's used
         * and any CSS rule can still override it, e.g. .bar[data-index="3"] for a single value.
         * @private
         */
        #createItemElement(container, cssClassOption, dataset, index)
        {
            const element = $lib.element({ container: container, attrs: { class: this.#getItemCssClass(cssClassOption, dataset), 'data-index': index } }),
                color = (dataset.colors && dataset.colors[index]) || dataset.color; // a color per value overrides the dataset color

            element.style.setProperty('--color', color);
            this.#bindItem(element, dataset, index);

            return element;
        }

        #getItemCssClass(cssClassOption, dataset)
        {
            return `${this.getCssClass(cssClassOption)} ${dataset.cssClass || ''}`.trim();
        }

        #createSvgElement(tag, container, attrs)
        {
            const element = this.ownerDocument.createElementNS('http://www.w3.org/2000/svg', tag);

            Object.entries(attrs).forEach(([name, value]) => element.setAttribute(name, value));
            container.appendChild(element);

            return element;
        }

        #createLabels()
        {
            const labels = $lib.element({ container: this, attrs: { class: this.getCssClass(this.classOption.LABELS) } });

            this.categories.forEach(category =>
            {
                $lib.element({ tag: 'span', container: labels, attrs: { class: this.getCssClass(this.classOption.LABEL) } }).innerText = category;
            });
        }

        #createLegend()
        {
            const legend = $lib.element({ container: this, attrs: { class: this.getCssClass(this.classOption.LEGEND) } });

            this.datasets.forEach(dataset =>
            {
                const item = $lib.element({ container: legend, attrs: { class: this.getCssClass(this.classOption.LEGEND_ITEM) } }),
                    color = $lib.element({ tag: 'span', container: item, attrs: { class: this.getCssClass(this.classOption.LEGEND_ITEM_COLOR) } });

                color.style.setProperty('--color', dataset.color);
                $lib.element({ tag: 'span', container: item }).innerText = dataset.name;
            });
        }

        #bindItem(element, dataset, index)
        {
            const args = (e) => ({ dataset, index, category: this.categories[index], value: dataset.values[index], event: e }),
                key = this.#getItemKey(dataset, index);

            this.#itemElements.set(key, { element, dataset, index });

            $lib.on(element, 'pointerenter', (e) =>
            {
                this.#hoveredItemKey = key;
                this.#showTooltip(element, dataset, index);
                this.events.onItemEnter.fire(this, args(e));
            });

            $lib.on(element, 'pointerleave', (e) =>
            {
                if (this.#hoveredItemKey === key)
                    this.#hoveredItemKey = null;

                this.events.onItemLeave.fire(this, args(e));
            });

            $lib.on(element, 'click', (e) => { this.events.onItemClick.fire(this, args(e)); });
        }

        #showTooltip(element, dataset, index)
        {
            this.#tooltipManager.removeTooltip(this.id);
            this.#tooltipManager.addTooltip(this.id, `${this.categories[index]}<br>${dataset.name}: ${dataset.values[index]}`);
            this.#tooltipManager.addTrigger(element, this.id);
            this.#tooltipManager.showTooltip(element);
        }

        /**
         * Shows the tooltip again after a re-render when the pointer was on an item, on the new element of that item and with its new value.
         * The old element was removed without a reliable pointerleave, so the :hover check makes sure the pointer is still on the item.
         * @private
         */
        #restoreTooltip()
        {
            const item = this.#itemElements.get(this.#hoveredItemKey);

            if (!item || !item.element.matches(':hover'))
            {
                this.#hoveredItemKey = null;
                return;
            }

            this.#showTooltip(item.element, item.dataset, item.index);
        }

        /**
         * Assigns colors to datasets that have none, based on this.baseColor and evenly shifted in hue.
         * @private
         */
        #generateDatasetColors()
        {
            const [baseR, baseG, baseB] = this.#getBaseColorRgb(),
                [baseHue, baseSaturation, baseValue] = $lib.rgbToHsv(baseR, baseG, baseB),
                hueStep = 1 / Math.max(this.datasets.length, 1);

            this.datasets.forEach((dataset, index) =>
            {
                if (!dataset.color)
                {
                    const [r, g, b] = $lib.hsvToRgb((baseHue + index * hueStep) % 1, Math.max(baseSaturation, 0.6), Math.max(baseValue, 0.75));
                    dataset.color = '#' + $lib.rgbToHex(r, g, b);
                }
            });
        }

        /**
         * Gets the base color as [red, green, blue]: baseColor when set, otherwise the CSS variable --chart-base-color. Supports HEX and RGB notation.
         * @private
         */
        #getBaseColorRgb()
        {
            const color = this.baseColor ?? getComputedStyle(this).getPropertyValue('--chart-base-color').trim(); // trim: some browsers keep the space after the colon

            if (color.startsWith('#'))
                return $lib.hexToRgb(color);

            const numbers = color.match(/\d+(\.\d+)?/g); // rgb(59, 130, 246) and rgb(59 130 246) both give 59, 130, 246; an alpha value after them is ignored

            return [Math.round(Number(numbers[0])), Math.round(Number(numbers[1])), Math.round(Number(numbers[2]))];
        }

        #createTooltipManager(container, id, cloneId)
        {
            const tooltipBox = $UI.createComponent(componyx.UI.Box, {
                id: id + '_TooltipManagerBox',
                containerElement: container,
                trackPointer: true,
                alignX: componyx.UI.Box.AlignXOption.CENTER,
                alignY: componyx.UI.Box.AlignYOption.BOTTOM,
                expandDirection: componyx.UI.Box.ExpandDirectionOption.UP,
                autoInvertFit: true,
                animation: { showType: 0, hideType: 0 }
            });

            const component = $UI.createComponent(componyx.UI.TooltipManager, { id: id, containerElement: container });

            component.clone($UI.store[cloneId], this);
            Object.assign(component, { boxId: tooltipBox.id, selectableTooltipContent: false, arrowless: true });
            component.showing = true;
            component.events.onPostRender.priorityAdd(() => { this.isReady.apply(this); }, null, true);

            return component;
        }
    }

    /**
     * Represents a chart dataset: one set of values, one per category.
     * @class
     * @memberof componyx.UI.Chart
     */
    class Dataset
    {
        /**
         * @param {Object} [properties] The properties used to initialize the object.
         */
        constructor(properties)
        {
            /**
             * Gets or sets the id of the dataset.
             * @type {String}
             */
            this.id = null;

            /**
             * Gets or sets the name of the dataset, shown in the legend and tooltip.
             * @type {String}
             */
            this.name = null;

            /**
             * Gets or sets how the dataset is drawn (BAR, LINE or AREA).
             * @type {componyx.UI.Chart.DatasetTypeOption}
             */
            this.type = Chart.DatasetTypeOption.BAR;

            /**
             * Gets or sets the values, one per category. Use null for a category without data: a bar is left out and a line or area gets a gap.
             * @type {Array.<(Number|null)>}
             */
            this.values = [];

            /**
             * Gets or sets the CSS color value of the dataset.
             * @type {String}
             */
            this.color = null;

            /**
             * Gets or sets the optional CSS end color of the bars, which then show a gradient from color to endColor.
             * @type {String}
             */
            this.endColor = null;

            /**
             * Gets or sets optional CSS colors per value, e.g. to highlight a single bar. A missing or empty entry uses color.
             * @type {String[]}
             */
            this.colors = null;

            /**
             * Gets or sets an optional CSS class added to every bar, dot, line or area of the dataset.
             * @type {String}
             */
            this.cssClass = null;

            /**
             * Gets or sets a value indicating whether a line or area shows a dot per value.
             * @type {Boolean}
             */
            this.showDots = true;

            Object.assign(this, properties);
        }
    }

    Chart.Dataset = Dataset;

    /**
    * OrientationOption
    * @readonly
    * @enum {string}
    */
    Chart.OrientationOption =
    {
        VERTICAL: 'vertical',
        HORIZONTAL: 'horizontal'
    };

    /**
    * DatasetTypeOption
    * @readonly
    * @enum {string}
    */
    Chart.DatasetTypeOption =
    {
        BAR: 'bar',
        LINE: 'line',
        AREA: 'area'
    };

    // Preserve HTMLElement prototype and extend it with $base.methods
    Object.assign(Chart.prototype, Object.fromEntries(Object.entries($base.methods).filter(([key]) => !['render', 'postRender', 'destroy', 'getCssClass'].includes(key))));

    // Restore the constructor reference
    Chart.prototype.constructor = Chart;
    componyx.UI.Chart = Chart;

    // Define the custom element
    customElements.define(`${componyx.UI.tagPrefix}${Chart.name.replace(/([A-Z])/g, '-$1').toLowerCase().replace(/^-/, '')}`, Chart); // cui-chart
})();
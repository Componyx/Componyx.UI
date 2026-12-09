/*! Componyx.UI | (c) E.H. Daanen / Componyx | BUSL-1.1 | componyx.com/license */
"use strict";

componyx.UI.form_modules = componyx.UI.form_modules || {};

componyx.UI.form_modules.ScoreFieldPanel = class ScoreFieldPanel
{
    constructor(form, configPanelManager)
    {
        this.form = form;
        this.cf = form.componentFactory;
        this.cpm = configPanelManager;
        this.labels = form.labels;
    }

    render(field)
    {
        const panelId = 'ScoreFieldPanel',
            templateId = field.panelTemplates?.[panelId] ?? panelId,
            panel = this.cpm.panelBar.panels.find(p => p.id === panelId),
            contentEl = panel.contentElement,
            idPrefix = `${this.form.id}_${panelId}_`,
            events = this.cpm.createBindingEvents(field);

        this.cpm.renderPanel(field, contentEl, [
            { id: 'label', label: this.labels.scoreFieldLabel, type: 'input' },
            { id: 'tooltip', type: 'textarea' },
            { id: 'width', label: this.labels.fieldWidth, fieldElement: this.cpm.createFieldWidthCombo(`${idPrefix}fieldWidth_input`, field, events), config: { tooltipId: this.cf.addTooltip(`${idPrefix}width_tooltip`, { tooltip: this.labels.fieldWidthTooltip }) } },
            { id: 'scoreRanges', label: this.labels.scoreRanges, fieldElement: this.#createScoreRanges(field, idPrefix) },
            { id: 'lineBreak', type: 'checkbox', config: { switch: true } },
            { id: 'visible', type: 'checkbox', config: { switch: true } }
        ], templateId, idPrefix);

        this.cpm.bindProperties(field, contentEl);
    }

    /**
     * Creates the score ranges grid. It uses the same grid layout as the field options: an empty first cell, four value cells and the remove button.
     * @private
     * @param {componyx.UI.Form.ScoreField} field - The score field.
     * @param {string} idPrefix - The id prefix of the panel.
     * @returns {HTMLElement} The grid element.
     */
    #createScoreRanges(field, idPrefix)
    {
        const grid = $lib.element(null, null, 'div', null, '', { className: this.cpm.getCssClass(this.cpm.classOption.FIELD_OPTIONS) }),
            headerRow = $lib.element(grid, null, 'div', null, '', { className: this.cpm.getCssClass(this.cpm.classOption.FIELD_OPTIONS_HEADER) });

        $lib.element(headerRow, null); // empty first cell
        $lib.element(headerRow, null, 'div', this.labels.scoreRangeFromHeader, { title: this.labels.scoreRangeFromHeader });
        $lib.element(headerRow, null, 'div', this.labels.scoreRangeLabelHeader, { title: this.labels.scoreRangeLabelHeader });
        $lib.element(headerRow, null, 'div', this.labels.scoreRangeBackgroundHeader, { title: this.labels.scoreRangeBackgroundHeader });
        $lib.element(headerRow, null, 'div', this.labels.scoreRangeColorHeader, { title: this.labels.scoreRangeColorHeader });
        $lib.element(headerRow, null); // action column

        (field.scoreRanges || []).forEach(range => this.#createScoreRange(grid, field, range, idPrefix));
        this.#createScoreRange(grid, field, new this.form.constructor.ScoreRange(), idPrefix);

        return grid;
    }

    /**
     * Creates a row in the score ranges grid. A new range is added to the field once a value is entered.
     * @private
     * @param {HTMLElement} grid - The grid element.
     * @param {componyx.UI.Form.ScoreField} field - The score field.
     * @param {componyx.UI.Form.ScoreRange} range - The score range.
     * @param {string} idPrefix - The id prefix of the panel.
     */
    #createScoreRange(grid, field, range, idPrefix)
    {
        if ($lib.isEmpty(range.id))
            range.id = this.form.guid();

        const isNew = !field.scoreRanges.some(r => r.id === range.id),
            baseCssClass = this.cpm.getCssClass(this.cpm.classOption.FIELD_OPTIONS_ITEM),
            cssClass = isNew ? `${baseCssClass} ${this.cpm.getCssClass(this.cpm.classOption.FIELD_OPTIONS_ITEM_NEW)}` : baseCssClass,
            id = `${idPrefix}${range.id}`,
            colorPickerId = this.form.colorPicker.id,
            row = $lib.element({ container: grid, tag: 'div', props: { className: cssClass, "_scoreRange": range } }),
            save = () => this.#saveScoreRange(field, row, idPrefix);

        $lib.element(row, null); // empty first cell, the order of the ranges doesn't matter
        this.cf.createNumericBox($lib.element(row, null), `${id}_from`, this.form.scoreRangeFromNumericBoxId, { name: 'from', _disableDataBinding: true, trailingZeros: false, precision: 2, showButtons: false, value: range.from, events: { onChange: save } });
        $lib.element(row, null, 'div', this.cf.createTextInput(`${id}_label`, 'label', range.label, this.labels.newItemPrefix + this.labels.scoreRange, { input: save }));
        this.cf.createColorButton($lib.element(row, null), `${id}_backgroundColor`, this.form.scoreRangeColorButtonId, { colorPickerId, _disableDataBinding: true, value: range.backgroundColor, events: { onConfirm: save } });
        this.cf.createColorButton($lib.element(row, null), `${id}_color`, this.form.scoreRangeColorButtonId, { colorPickerId, _disableDataBinding: true, value: range.color, events: { onConfirm: save } });
        $lib.element(row, null); // action column

        if (!isNew)
            this.#createRemoveButton(field, row, idPrefix);
    }

    /**
     * Saves the values of a row to its score range. A new range is added to the field once from is set, and a new empty row is created.
     * @private
     * @param {componyx.UI.Form.ScoreField} field - The score field.
     * @param {HTMLElement} row - The row element.
     * @param {string} idPrefix - The id prefix of the panel.
     */
    #saveScoreRange(field, row, idPrefix)
    {
        const rangeId = row._scoreRange.id,
            id = `${idPrefix}${rangeId}`,
            index = field.scoreRanges.findIndex(r => r.id === rangeId),
            range = (index > -1) ? field.scoreRanges[index] : row._scoreRange, // use the stored range when it exists, like the options panel does
            from = $UI.store[`${id}_from`].getNumberValue(),
            label = row.querySelector('input[name="label"]').value.trim(),
            backgroundColor = $UI.store[`${id}_backgroundColor`].getValue() || null,
            color = $UI.store[`${id}_color`].getValue() || null;

        if (index === -1 && from === null) // a range only applies from a score, so it's added once from is set
            return;

        this.form.dataObserver.shouldProcessChanges = true;

        range.from = from;
        range.label = label;
        range.backgroundColor = backgroundColor;
        range.color = color;

        if (index === -1)
        {
            field.scoreRanges.push(range);
            row.classList.remove(this.cpm.getCssClass(this.cpm.classOption.FIELD_OPTIONS_ITEM_NEW));
            this.#createRemoveButton(field, row, idPrefix);
            this.#createScoreRange(row.parentElement, field, new this.form.constructor.ScoreRange(), idPrefix);
        }

        this.form.updateField(field);
    }

    /**
     * Creates the remove button of a score range row.
     * @private
     * @param {componyx.UI.Form.ScoreField} field - The score field.
     * @param {HTMLElement} row - The row element.
     * @param {string} idPrefix - The id prefix of the panel.
     */
    #createRemoveButton(field, row, idPrefix)
    {
        const rangeId = row._scoreRange.id;

        this.cf.createButton(row.lastElementChild, `${idPrefix}${rangeId}_remove`, this.form.removeScoreRangeButtonId,
            {
                hasIcon: true,
                cssClassIcon: 'ico-bin',
                cssClass: this.cpm.getCssClass(this.cpm.classOption.REMOVE),
                command: () =>
                {
                    const index = field.scoreRanges.findIndex(r => r.id === rangeId);

                    if (index !== -1)
                        field.scoreRanges.splice(index, 1);

                    row.remove();
                    this.form.updateField(field);
                }
            });
    }
}

export default componyx.UI.form_modules.ScoreFieldPanel;
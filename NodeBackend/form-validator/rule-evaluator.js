/**
 * The rule evaluation of the Form's RuleEngine.js, for the server: runs the rules with the submitted values to find out
 * whether a field was visible, disabled and required, and which sections were jumped over.
 * Operators, #evaluateCase, #evaluateGroup, #evaluateRule and #getRuleTarget are copied from RuleEngine.js; only the parts
 * that need the browser (the form and its DataBinder) are replaced by reading the definition and the submitted values.
 * Rule cases run as if their trigger is ALWAYS and their run visibility doesn't matter, in the order of the definition.
 */

import { getNode, hasKey } from './form-values.js';

const InputTypeOption = { CHECKBOX: 2, SWITCH: 4 };

const RuleComparisonOperatorOption = { VISIBLE: 'visible', HIDDEN: 'hidden', ENABLED: 'enabled', DISABLED: 'disabled', REQUIRED: 'required', OPTIONAL: 'optional' };

// the actions of ActionManager.js that don't wait. Confirm and the api_ actions wait for the user or a server call (mustAwait) and can stop
// the rest of their rule case, and so can a custom action: the server can't know whether the actions after them ran
const _directActions = new Set(['value', 'expression', 'feedback', 'alert', 'hide', 'show', 'disable', 'enable', 'required', 'optional',
    'readonly', 'editable', 'disable_next', 'enable_next', 'cancel_submit', 'show_section', 'end_form']);

// RuleEngine.js: Operators (unchanged)
const Operators = {
    equal: (a, b) =>
    {
        if (Array.isArray(a) && Array.isArray(b))
            return a.length === b.length && a.every(x => b.includes(x));
        if (Array.isArray(a))
            return a.includes(b);
        if (Array.isArray(b))
            return b.includes(a);
        return a === b;
    },

    not_equal: (a, b) =>
    {
        if (Array.isArray(a) && Array.isArray(b))
            return !(a.length === b.length && a.every(x => b.includes(x)));
        if (Array.isArray(a))
            return !a.includes(b);
        if (Array.isArray(b))
            return !b.includes(a);
        return a !== b;
    },

    greater_than: (a, b) =>
    {
        if (Array.isArray(a)) return a.length > b;
        return a > b;
    },

    greater_than_or_equal: (a, b) =>
    {
        if (Array.isArray(a)) return a.length >= b;
        return a >= b;
    },

    less_than: (a, b) =>
    {
        if (Array.isArray(a)) return a.length < b;
        return a < b;
    },

    less_than_or_equal: (a, b) =>
    {
        if (Array.isArray(a)) return a.length <= b;
        return a <= b;
    },

    contains: (a, b) =>
    {
        if (Array.isArray(a) && Array.isArray(b))
            return b.some(x => a.includes(x)); // any overlap
        if (Array.isArray(a))
            return a.includes(b);
        if (typeof a === 'string')
            return a.indexOf(b) !== -1;
        return false;
    },

    not_contains: (a, b) =>
    {
        if (Array.isArray(a) && Array.isArray(b))
            return b.every(x => !a.includes(x)); // no overlap
        if (Array.isArray(a))
            return !a.includes(b);
        if (typeof a === 'string')
            return a.indexOf(b) === -1;
        return false;
    },

    starts_with: (a, b) => typeof a === 'string' && a.startsWith(b),
    ends_with: (a, b) => typeof a === 'string' && a.endsWith(b),

    empty: (a) =>
    {
        if (Array.isArray(a)) return a.length === 0;
        return a == null || a === '';
    },

    not_empty: (a) =>
    {
        if (Array.isArray(a)) return a.length > 0;
        return !(a == null || a === '');
    }
};

/**
 * The state of a field after the rules ran with the submitted values. A null value means the server can't know it:
 * the action that sets it comes after an action that may wait for a confirmation or a server call,
 * or rules of more than one field set it, so the outcome depends on which the user changed last.
 */
class FieldState
{
    visible = true;
    disabled = false;
    required = false;
    skipped = false; // a rule jumped over the field's section (show_section) or ended the form before it (end_form)

    /**
     * Gets a value indicating whether the field was active (shown and enabled) when the form was submitted.
     * @param {boolean} present A value indicating whether the field's key was submitted; it decides when the state is unknown.
     */
    isActive(present)
    {
        if (this.skipped || this.visible === false || this.disabled === true)
            return false;

        if (this.visible === null || this.disabled === null)
            return present; // the browser only submits the keys of active fields

        return true;
    }
}

class RuleEvaluator
{
    #rootSets;
    #values;
    #fields;
    #parents = new Map(); // node -> parent node, plain objects don't know their parent
    #nodesById = new Map();
    #inProgress = new Set(); // fields whose state is being determined, for rules that check each other's state

    // per field or field set: the fields whose rules set its visible, disabled or required state. When rules of more than one field set the same state,
    // the browser's outcome depends on which of them the user changed last, so the server can't know it
    #visibleOwners = new Map();
    #disabledOwners = new Map();
    #requiredOwners = new Map();
    #skippedSections = null;
    #scope;            // the values of the field being determined: the root values or its repeat item
    #repeatSet = null; // the repeatable field set of the field being determined, or null

    /**
     * @param {object[]} rootSets The root sections or field sets of the definition.
     * @param {object} values The submitted values.
     */
    constructor(rootSets, values)
    {
        this.InputTypeOption = InputTypeOption;
        this.ComparisonOperatorOption = RuleComparisonOperatorOption;
        this.#rootSets = rootSets;
        this.#values = values;
        this.#scope = values;

        for (const node of rootSets)
            this.#collectNodes(node, null);

        this.#fields = rootSets.flatMap(node => this.#getFields(node));

        for (const field of this.#fields)
        {
            for (const ruleCase of field.ruleCases || [])
            {
                for (const action of ruleCase.actions || [])
                {
                    const actionId = action.runtimeActionId,
                        target = this.#getActionTarget(action, field);

                    if (actionId === 'show' || actionId === 'hide')
                        addOwner(this.#visibleOwners, target, field);
                    else if (actionId === 'disable' || actionId === 'enable')
                        addOwner(this.#disabledOwners, target, field);
                    else if (actionId === 'required' || actionId === 'optional')
                        addOwner(this.#requiredOwners, target, field);
                }
            }
        }
    }

    /**
     * Gets the state of a field or field set: its definition, changed by the show, hide, enable, disable, required and optional actions
     * of the rule cases that match, for the field (set) itself or one of its field sets.
     * @param {object} field The field or field set.
     * @param {object} scope The values the field reads from: the root values or its repeat item.
     * @returns {FieldState} The state of the field.
     */
    getState(field, scope)
    {
        const visible = new Map(), // set by a rule, per field or field set
            disabled = new Map();
        let required = (field.required === true);

        if (!this.#inProgress.has(field)) // a rule that (indirectly) checks this field's own state gets its definition
        {
            const previousScope = this.#scope,
                previousRepeatSet = this.#repeatSet;

            this.#inProgress.add(field);
            this.#scope = scope;
            this.#repeatSet = this.#getRepeatSet(field);

            for (const currentField of this.#fields)
            {
                for (const ruleCase of currentField.ruleCases || [])
                {
                    if (!this.#evaluateCase(ruleCase))
                        continue;

                    let mayHaveStopped = false;

                    for (const action of ruleCase.actions || [])
                    {
                        const actionId = action.runtimeActionId,
                            target = this.#getActionTarget(action, currentField),
                            outcome = mayHaveStopped ? null : true;

                        if (this.#isSelfOrParent(target, field))
                        {
                            if (actionId === 'show' || actionId === 'hide')
                                visible.set(target, (actionId === 'show') ? outcome : not(outcome));
                            else if (actionId === 'disable' || actionId === 'enable')
                                disabled.set(target, (actionId === 'disable') ? outcome : not(outcome));
                            else if (actionId === 'required' || actionId === 'optional')
                                required = (actionId === 'required') ? outcome : not(outcome);
                        }

                        if (!_directActions.has(actionId))
                            mayHaveStopped = true;
                    }
                }
            }

            this.#scope = previousScope;
            this.#repeatSet = previousRepeatSet;
            this.#inProgress.delete(field);
        }

        const requiredOwners = new Set(); // the required and optional actions on the field or its field sets all set the field's required flag

        for (let node = field; node; node = this.#parents.get(node))
            (this.#requiredOwners.get(node) || []).forEach(owner => requiredOwners.add(owner));

        const state = new FieldState();
        state.required = (requiredOwners.size > 1) ? null : required;
        state.skipped = this.#getSkippedSections().has(this.#getSection(field));

        for (let node = field; node; node = this.#parents.get(node)) // hidden or disabled when the field or one of its field sets is
        {
            const nodeVisible = hasMoreOwners(this.#visibleOwners, node) ? null : visible.has(node) ? visible.get(node) : (node.visible !== false),
                nodeDisabled = hasMoreOwners(this.#disabledOwners, node) ? null : disabled.has(node) ? disabled.get(node) : (node.disabled === true);

            if (node.type !== 'Section') // a section's visible state is just the current page
                state.visible = combine(state.visible, nodeVisible, false);

            state.disabled = combine(state.disabled, nodeDisabled, true);
        }

        return state;
    }

    // the sections a matching show_section rule jumps over, or that come after a matching end_form rule
    #getSkippedSections()
    {
        if (this.#skippedSections !== null)
            return this.#skippedSections;

        const sections = this.#rootSets.filter(node => node.type === 'Section'),
            previousScope = this.#scope,
            previousRepeatSet = this.#repeatSet;

        this.#skippedSections = new Set();
        this.#scope = this.#values; // the navigation rules read the root values
        this.#repeatSet = null;

        for (let index = 0; index < sections.length; index++)
        {
            for (const field of this.#getFields(sections[index]))
            {
                for (const ruleCase of field.ruleCases || [])
                {
                    if (!this.#evaluateCase(ruleCase))
                        continue;

                    const from = (ruleCase.runVisibility === 'section_hidden') ? 0 : index; // also runs from other pages, so it may jump before the user gets here

                    for (const action of ruleCase.actions || [])
                    {
                        let to;

                        if (action.runtimeActionId === 'end_form')
                            to = sections.length;
                        else if (action.runtimeActionId === 'show_section')
                            to = sections.findIndex(section => section.id === action.value);
                        else
                            continue;

                        for (let skipped = from + 1; skipped < to; skipped++) // the sections jumped over (none for a jump back)
                            this.#skippedSections.add(sections[skipped]);
                    }
                }
            }
        }

        this.#scope = previousScope;
        this.#repeatSet = previousRepeatSet;

        return this.#skippedSections;
    }

    // like the actions: the field set the action targets, or the field the rule case belongs to
    #getActionTarget(action, currentField)
    {
        return action.targetFieldSetId ? this.#nodesById.get(action.targetFieldSetId) : currentField;
    }

    // RuleEngine.js: #evaluateCase (unchanged)
    #evaluateCase(ruleCase)
    {
        if (!ruleCase.ruleGroups || ruleCase.ruleGroups.length === 0) return true;

        let result;
        const groups = ruleCase.ruleGroups;

        for (let index = 0; index < groups.length; index++)
        {
            const matched = this.#evaluateGroup(groups[index]);

            if (index === 0)
            {
                result = matched;
            }
            else
            {
                const op = groups[index - 1].logicalOperator || 'AND';
                result = (op === 'OR') ? (result || matched) : (result && matched);
            }
        }

        return result;
    }

    // RuleEngine.js: #evaluateGroup (unchanged)
    #evaluateGroup(group)
    {
        if (!group?.rules || group.rules.length === 0) return false;

        let result;
        const rules = group.rules;

        for (let index = 0; index < rules.length; index++)
        {
            const matched = this.#evaluateRule(rules[index]);

            if (index === 0)
            {
                result = matched;
            }
            else
            {
                // operator that combines rules[i-1] with rules[i]
                const op = rules[index - 1].logicalOperator || 'AND';
                result = (op === 'OR') ? (result || matched) : (result && matched);
            }
        }

        return result;
    }

    // RuleEngine.js: #evaluateRule, with getModelValue reading the submitted values and the states from getState
    #evaluateRule(rule)
    {
        if (!rule?.sourceId || !rule.comparisonOperator)
            return false;

        const target = this.#getRuleTarget(rule);
        if (!target)
            return false;

        const isValueOperator = Operators.hasOwnProperty(rule.comparisonOperator);
        let valueToCheck;

        if (isValueOperator)
        {
            if (target.inputType === this.InputTypeOption.CHECKBOX || target.inputType === this.InputTypeOption.SWITCH)
            {
                const arrVal = this.#getModelValue(target);

                if (Array.isArray(arrVal))
                {
                    if (target.componentSettings?.range)
                    {
                        valueToCheck = rule.isRangeEnd ? arrVal[1] : arrVal[0];
                    }
                    else
                        valueToCheck = arrVal;
                }
                else
                {
                    valueToCheck = (target.options || []).filter(opt =>
                    {
                        return !!this.#getModelValue(opt, target); // make boolean of result
                    }).map(opt => (opt.value !== undefined ? opt.value : (opt.name || null))).filter(v => v !== null); // first filter all checked options, then either take the value (if set), otherwise the name
                }
            }
            else
            {
                valueToCheck = this.#getModelValue(target);
            }

            const operatorFn = Operators[rule.comparisonOperator];
            return operatorFn ? operatorFn(valueToCheck, rule.value) : false;
        }
        else
        {
            const targetScope = this.#getScope(target),
                state = this.getState(target, targetScope),
                values = {
                    visible: state.visible ?? hasKey(targetScope, target.bindingKey || target.name), // unknown: the submitted key tells
                    disabled: state.disabled === true,
                    required: state.required === true
                };

            const propMap = {
                [this.ComparisonOperatorOption.VISIBLE]: ['visible', true],
                [this.ComparisonOperatorOption.DISABLED]: ['disabled', true],
                [this.ComparisonOperatorOption.REQUIRED]: ['required', true],
                [this.ComparisonOperatorOption.HIDDEN]: ['visible', false],
                [this.ComparisonOperatorOption.ENABLED]: ['disabled', false],
                [this.ComparisonOperatorOption.OPTIONAL]: ['required', false],
            };

            const [propertyName, expectedValue] = propMap[rule.comparisonOperator];
            return values[propertyName] === expectedValue;
        }
    }

    // RuleEngine.js: #getRuleTarget, with the fields of the definition
    #getRuleTarget(rule)
    {
        if (!rule?.sourceId) return null;

        return this.#fields.find(field => field.id === rule.sourceId) || null;
    }

    // DataBinder.getModelValue: the value at the binding key (or name); an option without its own key uses its field's key
    #getModelValue(item, field = null)
    {
        const key = item.bindingKey || item.name || field?.bindingKey || field?.name;
        return key ? getNode(this.#getScope(field || item), key) : undefined;
    }

    // the field being determined reads from its own repeat item; a field in the same repeatable set does too, any other field from the root values
    // (a field in another repeatable set from its first item, the original, as the client reads it)
    #getScope(field)
    {
        const repeatSet = this.#getRepeatSet(field);

        if (repeatSet === null)
            return this.#values;

        if (repeatSet === this.#repeatSet)
            return this.#scope;

        const items = getNode(this.#values, repeatSet.id);
        return (Array.isArray(items) && items.length > 0) ? items[0] : null;
    }

    // like Form.getFields: all fields of a field set, also from nested field sets (clones of a repeated set are left out, the original stands for them)
    #getFields(node)
    {
        if (node.repeatGroupId)
            return [];

        if (node.type === 'Field')
            return [node];

        return (node.fields || []).concat((node.fieldSets || []).flatMap(fieldSet => this.#getFields(fieldSet)));
    }

    #collectNodes(node, parent)
    {
        this.#parents.set(node, parent);

        if (!node.repeatGroupId)
            this.#nodesById.set(node.id, node);

        for (const child of (node.fieldSets || []).concat(node.fields || []))
            this.#collectNodes(child, node);
    }

    #isSelfOrParent(target, field)
    {
        for (let node = field; node; node = this.#parents.get(node))
        {
            if (node === target)
                return true;
        }

        return false;
    }

    #getSection(field)
    {
        let root = field;

        while (this.#parents.get(root))
            root = this.#parents.get(root);

        return (root.type === 'Section') ? root : null;
    }

    #getRepeatSet(node)
    {
        for (let parent = this.#parents.get(node); parent; parent = this.#parents.get(parent))
        {
            if (parent.type === 'FieldSet' && parent.repeatable)
                return parent;
        }

        return null;
    }
}

function addOwner(owners, target, owner)
{
    if (!owners.has(target))
        owners.set(target, new Set());

    owners.get(target).add(owner);
}

function hasMoreOwners(owners, target)
{
    return owners.has(target) && owners.get(target).size > 1;
}

// null (unknown) stays null
function not(value)
{
    return (value === null) ? null : !value;
}

// the deciding value wins, then unknown
function combine(current, value, decidingValue)
{
    if (current === decidingValue || value === decidingValue)
        return decidingValue;

    return (current === null || value === null) ? null : !decidingValue;
}

export { RuleEvaluator, FieldState };

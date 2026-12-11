/**
 * Server-side validation of submitted Form values.
 * Checks the values a client posts against the Form definition: required fields, data types, lengths, ranges, patterns and options.
 * The form's rules run with the submitted values, so only fields that were shown and enabled are checked.
 * @namespace FormValidator
 * @memberof componyx.ui
 */

// Port of Componyx.UI.FormValidator (C#).

import { getNode, hasKey, isObject } from './form-validator/form-values.js';
import { RuleEvaluator } from './form-validator/rule-evaluator.js';

/**
* Data type options, the subset of componyx.UI.Validator.DataTypeOption that is validated on the server.
* @readonly
* @enum {number}
*/
const DataTypeOption =
{
    INTEGER: 0,
    FLOAT: 1,
    DATETIME: 2,
    EMAIL: 3,
    URL: 4
};

/**
* Rule type options, the subset of componyx.UI.Validator.TypeOption that is validated on the server.
* @readonly
* @enum {number}
*/
const TypeOption =
{
    REQUIRED: 0,
    DATATYPE: 1,
    LENGTH: 2,
    RANGE: 3,
    REGEX: 4,
    COMPARE: 5
};

const _integerPattern = /^\s*[+-]?\d+\s*$/,
    _floatPattern = /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/,
    _datePattern = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/; // yyyy-mm-dd, optionally with a time (no time zone)

/**
 * Validates the submitted form values against the form definition.
 * The form's rules run with the submitted values, so a field is only validated when it was shown and enabled, and required follows the rules too.
 * The server can't know a state when its action comes after an action that waits for a confirmation or a server call,
 * or when rules of more than one field set it: then the submitted key decides whether the field was active, and required is not checked.
 * Pass valuesJson as received: dropping null values or renaming keys breaks these checks.
 * @param {string} definitionJson The form definition JSON.
 * @param {string} valuesJson The submitted form values JSON. Fields are stored by name or binding key. A repeatable field set is stored as an object key, where the key is the field set id and the value is the array of repeated values.
 * @param {function(object): boolean} [isActive] An extra check whether a field is validated (default: all fields).
 * @returns {{ isValid: boolean, errors: Object<string, number[]> }} The validation result with the failed rule types per value path.
 * @example
 * import { validate } from '@componyx/ui/node-backend/form-validator.js';
 *
 * const result = validate(definitionJson, valuesJson);
 *
 * if (!result.isValid)
 * {
 *     // result.errors looks like: { "email": [1], "addresses[0].zipCode": [0] }
 * }
 * @memberof componyx.ui.FormValidator
 */
function validate(definitionJson, valuesJson, isActive)
{
    const rootSets = JSON.parse(definitionJson), // the root sections or field sets
        values = (valuesJson == null || valuesJson.trim() === '') ? {} : JSON.parse(valuesJson),
        entries = [],
        errors = {};

    if (!Array.isArray(rootSets))
        throw new Error('The form definition must be an array.');

    if (!isObject(values))
        throw new Error('The form values must be an object.');

    const rules = new RuleEvaluator(rootSets, values);

    for (const node of rootSets)
        collectFields(node, null, values, values, '', entries);

    for (const entry of entries)
    {
        const state = rules.getState(entry.field, entry.scope);

        if ((isActive && !isActive(entry.field)) || !state.isActive(entry.present))
            continue;

        const compareFieldId = entry.field.validationSettings?.compareFieldId,
            compareEntry = compareFieldId ? findCompareEntry(entry, entries, compareFieldId) : null,
            failedRules = validateField(entry, compareEntry, state.required === true); // unknown: not checked

        if (failedRules.length > 0)
            errors[entry.path] = failedRules;
    }

    for (const fieldSet of getFieldSets(rootSets))
    {
        const items = getNode(values, fieldSet.id),
            maxRepeats = fieldSet.maxRepeats || 0;

        if (fieldSet.repeatable && maxRepeats > 0 && Array.isArray(items) && items.length > maxRepeats // the client prevents this, so only a tampered request gets here
            && rules.getState(fieldSet, values).isActive(hasKey(values, fieldSet.id)))
            errors[fieldSet.id] = [TypeOption.RANGE];
    }

    return { isValid: Object.keys(errors).length === 0, errors: errors };
}

/**
 * Collects all fields with the values scope they read from, mirroring the client: fields inside a repeatable field set
 * read from that set's array item (keyed by the set's id), all other fields read from the root values.
 */
function collectFields(node, parent, root, scope, prefix, entries)
{
    if (node.repeatGroupId) // clones of a repeated set are covered by the original's value array
        return;

    if (node.type === 'Field')
    {
        const key = node.bindingKey || node.name || '';

        entries.push({ field: node, parent: parent, scope: scope, value: getValue(scope, key), path: prefix + key, present: hasKey(scope, key) });
        return;
    }

    if (node.type === 'FieldSet' && node.repeatable)
    {
        const id = node.id,
            submitted = getNode(root, id),
            items = Array.isArray(submitted) ? submitted : [],
            count = Math.max(items.length, 1); // validate at least one item, like the rendered original

        for (let index = 0; index < count; index++)
        {
            const item = (index < items.length) ? items[index] : null,
                itemPrefix = id + '[' + index + '].';

            for (const field of node.fields || [])
                collectFields(field, node, root, item, itemPrefix, entries);

            for (const set of node.fieldSets || [])
            {
                if (set.repeatable) // a nested repeatable set stores its own items from the root, so it's collected once
                {
                    if (index === 0)
                        collectFields(set, node, root, root, '', entries);
                }
                else // the fields of a layout field set are stored in this repeat item, like the DataBinder does
                    collectFields(set, node, root, item, itemPrefix, entries);
            }
        }

        return;
    }

    for (const child of (node.fieldSets || []).concat(node.fields || []))
        collectFields(child, node, root, scope, prefix, entries);
}

// like Form.getFieldSets: all field sets, also the nested ones (clones of a repeated set are left out, the original stands for them)
function getFieldSets(nodes)
{
    return nodes.filter(node => !node.repeatGroupId).flatMap(node => (node.type === 'FieldSet' ? [node] : []).concat(getFieldSets(node.fieldSets || [])));
}

function validateField(entry, compareEntry, required)
{
    const field = entry.field,
        settings = field.validationSettings || {},
        dataType = settings.dataType,
        text = entry.value,
        failed = [];

    if (text === null || text === '')
    {
        if (required)
            failed.push(TypeOption.REQUIRED);

        return failed;
    }

    if (!isOptionValue(field, text))
    {
        failed.push(TypeOption.DATATYPE);
        return failed;
    }

    const minLength = settings.minLength || 0, // 0 means not set, like the client
        maxLength = settings.maxLength || Infinity;

    if (typeof text !== 'string') // multi-value field (list): only required and length (the number of selected values) apply
    {
        if (text.length < minLength || text.length > maxLength)
            failed.push(TypeOption.LENGTH);

        return failed;
    }

    const typedValue = convert(text, dataType);

    if (typedValue === undefined)
    {
        failed.push(TypeOption.DATATYPE);
        return failed;
    }

    if ((dataType === DataTypeOption.EMAIL && !isEmail(text)) || (dataType === DataTypeOption.URL && !isUrl(text)))
        failed.push(TypeOption.DATATYPE);

    const isNumber = (dataType === DataTypeOption.INTEGER || dataType === DataTypeOption.FLOAT),
        isText = (!isNumber && dataType !== DataTypeOption.DATETIME),
        minRange = settings.minRange ?? null,
        maxRange = settings.maxRange ?? null,
        pattern = settings.pattern;

    if (isText && (text.length < minLength || text.length > maxLength))
        failed.push(TypeOption.LENGTH);

    if (isNumber && ((minRange !== null && typedValue < minRange) || (maxRange !== null && typedValue > maxRange)))
        failed.push(TypeOption.RANGE);

    if (isText && pattern && !isMatch(text, pattern))
        failed.push(TypeOption.REGEX);

    if (compareEntry !== null && !compare(text, compareEntry.value, dataType, settings.compareOperator))
        failed.push(TypeOption.COMPARE);

    return failed;
}

/**
 * Finds the compared field: in the same repeat item when both fields share a field set, otherwise its first occurrence.
 */
function findCompareEntry(entry, entries, compareFieldId)
{
    let first = null;

    for (const other of entries)
    {
        if (other.field.id !== compareFieldId)
            continue;

        if (other.parent === entry.parent && getItemPrefix(other.path) === getItemPrefix(entry.path))
            return other;

        if (first === null)
            first = other;
    }

    return first;
}

function getItemPrefix(path)
{
    return path.substring(0, path.lastIndexOf(']') + 1); // empty when the path is not inside a repeat item
}

function getValue(scope, key)
{
    const node = getNode(scope, key);

    if (node === undefined || node === null)
        return null;

    if (Array.isArray(node))
        return (node.length > 0) ? node : null;

    if (typeof node === 'boolean')
        return node ? 'true' : null; // unchecked counts as empty, like the client

    if (typeof node === 'string')
        return node;

    return (typeof node === 'number') ? String(node) : JSON.stringify(node); // numbers in invariant notation
}

function isOptionValue(field, value)
{
    const options = field.options || [];

    if (options.length === 0 || field.dataSourceId || field.componentSettings?.allowInput)
        return true; // no fixed options to check against

    if (options.some(option => option.name || option.bindingKey))
        return true; // options bound to their own keys hold their own values

    const allowed = new Set(options.map(option => toText(option.value)));

    return Array.isArray(value) ? value.every(item => allowed.has(toText(item))) : allowed.has(value);
}

function toText(value)
{
    if (typeof value === 'string')
        return value;

    return (value === undefined || value === null) ? '' : JSON.stringify(value); // numbers and booleans as submitted text, like getValue
}

/**
 * Converts an invariant string to the value of the data type (replaces ModelValidator.TryConvert).
 * Returns undefined when the text cannot be converted, null for an empty text, the text itself for text types,
 * and a number for integer, float and date (milliseconds) values.
 */
function convert(text, dataType)
{
    if (dataType !== DataTypeOption.INTEGER && dataType !== DataTypeOption.FLOAT && dataType !== DataTypeOption.DATETIME)
        return text;

    if (text.length === 0)
        return null;

    if (dataType === DataTypeOption.INTEGER)
        return _integerPattern.test(text) ? Number(text) : undefined;

    if (dataType === DataTypeOption.FLOAT)
        return _floatPattern.test(text) ? Number(text) : undefined;

    return parseDate(text.trim());
}

function parseDate(text)
{
    const match = _datePattern.exec(text);

    if (match === null)
        return undefined;

    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]),
        hour = Number(match[4] || 0), minute = Number(match[5] || 0), second = Number(match[6] || 0),
        millisecond = Number((match[7] || '0').padEnd(3, '0')),
        date = new Date(Date.UTC(year, month - 1, day, hour, minute, second, millisecond));

    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) // e.g. 2026-02-30
        return undefined;

    return date.getTime();
}

function isEmail(text)
{
    const index = text.indexOf('@'); // exactly one @, not first or last, like .NET's EmailAddressAttribute
    return index > 0 && index < text.length - 1 && index === text.lastIndexOf('@');
}

function isUrl(text)
{
    return /^(https?|ftp):\/\//i.test(text); // like .NET's UrlAttribute
}

function isMatch(value, pattern)
{
    try
    {
        return new RegExp(pattern).test(value); // partial match, like the client; note: no timeout in JavaScript
    }
    catch (error) // invalid pattern
    {
        return false;
    }
}

function compare(value, otherValue, dataType, operator)
{
    if (typeof otherValue !== 'string') // empty or multi-value
        return false;

    const first = convert(value, dataType),
        second = convert(otherValue, dataType);

    if (first === undefined || first === null || second === undefined || second === null) // invalid or empty
        return false;

    switch (operator)
    {
        case '<': return first < second;
        case '<=': return first <= second;
        case '>': return first > second;
        case '>=': return first >= second;
        case '!=': return first !== second;
        default: return first === second;
    }
}

export { validate };
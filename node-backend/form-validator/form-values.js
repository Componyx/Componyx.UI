/**
 * Reads the submitted values by (dotted) binding key, e.g. "address.city".
 * The values come from the request, so only their own keys are read: a key like "constructor" or "__proto__"
 * can't resolve to a member that every JavaScript object has.
 */

/**
 * Gets the value at a (dotted) binding key, or undefined when it's not there.
 */
function getNode(scope, key)
{
    let node = scope;

    for (const part of (key || '').split('.'))
        node = isObject(node) && Object.hasOwn(node, part) ? node[part] : undefined;

    return node;
}

/**
 * Gets a value indicating whether the (dotted) binding key is there, also when its value is null.
 */
function hasKey(scope, key)
{
    let node = scope;

    for (const part of (key || '').split('.'))
    {
        if (!isObject(node) || !Object.hasOwn(node, part))
            return false;

        node = node[part];
    }

    return true;
}

function isObject(value)
{
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export { getNode, hasKey, isObject };

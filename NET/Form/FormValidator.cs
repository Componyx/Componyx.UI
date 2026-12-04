using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using System.Linq;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using static Componyx.UI.FormJson;

namespace Componyx.UI
{
    /// <summary>
    /// Validates submitted values against a Form definition (the Form component's JSON), using each field's required flag and validation settings.
    /// Failed rules are reported as Validator rule types (componyx.UI.Validator.TypeOption), so the client shows its own (localized) message for each rule.
    /// </summary>
    public static class FormValidator
    {
        private const int DataTypeInteger = 0, DataTypeFloat = 1, DataTypeDateTime = 2, DataTypeEmail = 3, DataTypeUrl = 4;

        private const int RuleRequired = 0, RuleDataType = 1, RuleLength = 2, RuleRange = 3, RuleRegEx = 4, RuleCompare = 5;

        /// <summary>
        /// Validates the submitted form values against the form definition.
        /// </summary>
        /// <param name="definitionJson">The form definition JSON.</param>
        /// <param name="valuesJson">The submitted form values JSON. Fields are stored by name or binding key. A repeatable field set is stored as an object key, where the key is the field set id and the value is the array of repeated values.</param>
        /// <param name="isActive">An extra check whether a field (JSON node) is validated (default: all fields).</param>
        /// <returns>The validation result with the failed rule types per value path.</returns>
        /// <remarks>
        /// The form's rules run with the submitted values, so a field is only validated when it was shown and enabled, and required follows the rules too.
        /// The server can't know a state when its action comes after an action that waits for a confirmation or a server call,
        /// or when rules of more than one field set it: then the submitted key decides whether the field was active, and required is not checked.
        /// Pass valuesJson as received: dropping null values or renaming keys breaks these checks.
        /// </remarks>
        public static FormValidationResult Validate(string definitionJson, string valuesJson, Func<JsonNode, bool> isActive = null)
        {
            JsonArray rootSets = JsonNode.Parse(definitionJson).AsArray(); // the root sections or field sets; throws when the definition is not an array
            JsonObject values = string.IsNullOrWhiteSpace(valuesJson) ? new JsonObject() : JsonNode.Parse(valuesJson).AsObject();
            var entries = new List<Entry>();
            var errors = new Dictionary<string, List<int>>();
            var rules = new RuleEvaluator(rootSets, values);

            foreach (JsonNode node in rootSets)
                CollectFields(node, null, values, values, string.Empty, entries);

            foreach (Entry entry in entries)
            {
                FieldState state = rules.GetState(entry.Field, entry.Scope);

                if ((isActive != null && !isActive(entry.Field)) || !state.IsActive(entry.Present))
                    continue;

                string compareFieldId = Str(entry.Field["validationSettings"], "compareFieldId");
                Entry compareEntry = (compareFieldId != null) ? FindCompareEntry(entry, entries, compareFieldId) : null;
                List<int> failedRules = ValidateField(entry, compareEntry, state.Required == true); // unknown: not checked

                if (failedRules.Count > 0)
                    errors[entry.Path] = failedRules;
            }

            foreach (JsonNode fieldSet in GetFieldSets(rootSets))
            {
                string id = Str(fieldSet, "id");
                JsonArray items = values[id] as JsonArray;
                int maxRepeats = Int(fieldSet, "maxRepeats") ?? 0;

                if (Bool(fieldSet, "repeatable") && maxRepeats > 0 && items != null && items.Count > maxRepeats // the client prevents this, so only a tampered request gets here
                    && rules.GetState(fieldSet, values).IsActive(HasKey(values, id)))
                    errors[id] = new List<int> { RuleRange };
            }

            return new FormValidationResult(errors);
        }

        private static void CollectFields(JsonNode node, JsonNode parent, JsonObject root, JsonNode scope, string prefix, List<Entry> entries)
        {
            if (node == null || Str(node, "repeatGroupId") != null) // clones of a repeated set are covered by the original's value array
                return;

            string type = Str(node, "type");

            if (type == "Field")
            {
                string key = GetKey(node);

                entries.Add(new Entry(node, parent, scope, GetValue(scope, key), prefix + key, HasKey(scope, key)));
                return;
            }

            if (type == "FieldSet" && Bool(node, "repeatable"))
            {
                string id = Str(node, "id");
                JsonArray items = root[id] as JsonArray;

                if (items == null)
                    items = new JsonArray();

                int count = Math.Max(items.Count, 1); // validate at least one item, like the rendered original

                for (int index = 0; index < count; index++)
                {
                    JsonNode item = (index < items.Count) ? items[index] : null;
                    string itemPrefix = id + "[" + index + "].";

                    foreach (JsonNode field in Children(node, "fields"))
                        CollectFields(field, node, root, item, itemPrefix, entries);

                    foreach (JsonNode set in Children(node, "fieldSets"))
                    {
                        if (Bool(set, "repeatable")) // a nested repeatable set stores its own items from the root, so it's collected once
                        {
                            if (index == 0)
                                CollectFields(set, node, root, root, string.Empty, entries);
                        }
                        else // the fields of a layout field set are stored in this repeat item, like the DataBinder does
                            CollectFields(set, node, root, item, itemPrefix, entries);
                    }
                }

                return;
            }

            foreach (JsonNode child in ChildNodes(node))
                CollectFields(child, node, root, scope, prefix, entries);
        }

        private static List<int> ValidateField(Entry entry, Entry compareEntry, bool required)
        {
            JsonNode field = entry.Field;
            JsonNode settings = field["validationSettings"];
            int? dataType = Int(settings, "dataType");
            var failed = new List<int>();
            string text = entry.Value as string;

            if (entry.Value == null || (text != null && text.Length == 0))
            {
                if (required)
                    failed.Add(RuleRequired);

                return failed;
            }

            if (!IsOptionValue(field, entry.Value))
            {
                failed.Add(RuleDataType);
                return failed;
            }

            int minLength = Int(settings, "minLength") ?? 0, maxLength = Int(settings, "maxLength") ?? 0; // 0 means not set, like the client

            if (text == null) // multi-value field (list): only required and length (the number of selected values) apply
            {
                int count = ((JsonArray)entry.Value).Count;

                if ((minLength > 0 && count < minLength) || (maxLength > 0 && count > maxLength))
                    failed.Add(RuleLength);

                return failed;
            }

            Type valueType = GetValueType(dataType);

            if (!ModelValidator.TryConvert(text, valueType, out object typedValue))
            {
                failed.Add(RuleDataType);
                return failed;
            }

            if ((dataType == DataTypeEmail && !new EmailAddressAttribute().IsValid(text)) || (dataType == DataTypeUrl && !new UrlAttribute().IsValid(text)))
                failed.Add(RuleDataType);

            if (valueType == typeof(string) && (minLength > 0 || maxLength > 0)
                && !new StringLengthAttribute(maxLength > 0 ? maxLength : int.MaxValue) { MinimumLength = minLength }.IsValid(text))
                failed.Add(RuleLength);

            double? minRange = Dbl(settings, "minRange"), maxRange = Dbl(settings, "maxRange");

            if ((valueType == typeof(long?) || valueType == typeof(decimal?)) && (minRange != null || maxRange != null)
                && !new RangeAttribute(minRange ?? double.MinValue, maxRange ?? double.MaxValue).IsValid(typedValue))
                failed.Add(RuleRange);

            string pattern = Str(settings, "pattern");

            if (valueType == typeof(string) && !string.IsNullOrEmpty(pattern) && !IsMatch(text, pattern))
                failed.Add(RuleRegEx);

            if (compareEntry != null && !Compare(text, compareEntry.Value, valueType, Str(settings, "compareOperator")))
                failed.Add(RuleCompare);

            return failed;
        }

        private static Entry FindCompareEntry(Entry entry, List<Entry> entries, string compareFieldId)
        {
            Entry first = null;

            foreach (Entry e in entries)
            {
                if (Str(e.Field, "id") != compareFieldId)
                    continue;

                if (e.Parent == entry.Parent && GetItemPrefix(e.Path) == GetItemPrefix(entry.Path))
                    return e;

                if (first == null)
                    first = e;
            }

            return first;
        }

        private static string GetItemPrefix(string path)
        {
            int index = path.LastIndexOf(']');
            return (index >= 0) ? path.Substring(0, index + 1) : string.Empty;
        }

        private static Type GetValueType(int? dataType)
        {
            if (dataType == DataTypeInteger)
                return typeof(long?);

            if (dataType == DataTypeFloat)
                return typeof(decimal?);

            if (dataType == DataTypeDateTime)
                return typeof(DateTime?);

            return typeof(string);
        }

        private static object GetValue(JsonNode scope, string key)
        {
            JsonNode node = GetNode(scope, key);

            if (node == null)
                return null;

            JsonArray array = node as JsonArray;

            if (array != null)
                return (array.Count > 0) ? array : null;

            JsonValue jsonValue = node as JsonValue;

            if (jsonValue != null)
            {
                if (jsonValue.TryGetValue(out string text))
                    return text;

                if (jsonValue.TryGetValue(out bool isChecked))
                    return isChecked ? "true" : null; // unchecked counts as empty, like the client
            }

            return node.ToJsonString(); // numbers in invariant notation
        }

        private static bool IsOptionValue(JsonNode field, object value)
        {
            List<JsonNode> options = Children(field, "options");

            if (options.Count == 0 || Str(field, "dataSourceId") != null || Bool(field["componentSettings"], "allowInput"))
                return true; // no fixed options to check against

            if (options.Any(option => Str(option, "name") != null || Str(option, "bindingKey") != null))
                return true; // options bound to their own keys hold their own values

            var allowed = new HashSet<string>(options.Select(option => ToText(option["value"])));

            JsonArray list = value as JsonArray;
            return (list != null) ? list.All(item => allowed.Contains(ToText(item))) : allowed.Contains((string)value);
        }

        private static string ToText(JsonNode node)
        {
            JsonValue jsonValue = node as JsonValue;

            if (jsonValue != null && jsonValue.TryGetValue(out string text))
                return text;

            return (node != null) ? node.ToJsonString() : string.Empty; // numbers and booleans as submitted text, like GetValue
        }

        private static bool IsMatch(string value, string pattern)
        {
            try
            {
                return Regex.IsMatch(value, pattern, RegexOptions.None, TimeSpan.FromSeconds(1)); // partial match, like RegExp.test on the client
            }
            catch (Exception) // invalid pattern or timeout
            {
                return false;
            }
        }

        private static bool Compare(object value, object otherValue, Type valueType, string op)
        {
            if (!ModelValidator.TryConvert(value, valueType, out object a) || !ModelValidator.TryConvert(otherValue, valueType, out object b))
                return false;

            IComparable comparable = a as IComparable;

            if (comparable == null || b == null)
                return false;

            int result = comparable.CompareTo(b);

            switch (op)
            {
                case "<": return result < 0;
                case "<=": return result <= 0;
                case ">": return result > 0;
                case ">=": return result >= 0;
                case "!=": return result != 0;
                default: return result == 0;
            }
        }

        /// <summary>
        /// A field from the definition, with its parent node, the values it reads from, its submitted value and its value path.
        /// </summary>
        private class Entry
        {
            public JsonNode Field { get; }
            public JsonNode Parent { get; }
            public JsonNode Scope { get; }
            public object Value { get; }
            public string Path { get; }
            public bool Present { get; }

            public Entry(JsonNode field, JsonNode parent, JsonNode scope, object value, string path, bool present)
            {
                Field = field;
                Parent = parent;
                Scope = scope;
                Value = value;
                Path = path;
                Present = present;
            }
        }
    }
}

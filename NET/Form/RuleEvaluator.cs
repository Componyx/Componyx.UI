using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json.Nodes;
using static Componyx.UI.FormJson;

namespace Componyx.UI
{
    /// <summary>
    /// The rule evaluation of the Form's RuleEngine.js, for the server: runs the rules with the submitted values to find out
    /// whether a field was visible, disabled and required, and which sections were jumped over.
    /// Operators, EvaluateCase, EvaluateGroup, EvaluateRule and GetRuleTarget follow RuleEngine.js; only the parts that need the browser
    /// (the form and its DataBinder) are replaced by reading the definition and the submitted values.
    /// Rule cases run as if their trigger is ALWAYS and their run visibility doesn't matter, in the order of the definition.
    /// Equal compares like ===, so a number never equals its text; greater and less than compare like JavaScript, so "18" counts as 18.
    /// </summary>
    internal class RuleEvaluator
    {
        // componyx.UI.Form.InputTypeOption
        private const int InputCheckBox = 2, InputSwitch = 4;

        // the actions of ActionManager.js that don't wait. Confirm and the api_ actions wait for the user or a server call (mustAwait) and can stop
        // the rest of their rule case, and so can a custom action: the server can't know whether the actions after them ran
        private static readonly HashSet<string> DirectActions = new HashSet<string> { "value", "expression", "feedback", "alert", "hide", "show", "disable", "enable", "required", "optional",
            "readonly", "editable", "disable_next", "enable_next", "cancel_submit", "show_section", "end_form" };

        // RuleEngine.js: Operators
        private static readonly Dictionary<string, Func<object, object, bool>> Operators = new Dictionary<string, Func<object, object, bool>>
        {
            { "equal", (a, b) =>
                {
                    List<object> listA = a as List<object>, listB = b as List<object>;

                    if (listA != null && listB != null)
                        return listA.Count == listB.Count && listA.All(x => Includes(listB, x));
                    if (listA != null)
                        return Includes(listA, b);
                    if (listB != null)
                        return Includes(listB, a);
                    return Same(a, b);
                }
            },

            { "not_equal", (a, b) => !Operators["equal"](a, b) },

            { "greater_than", (a, b) => CompareValues(a, b) > 0 },
            { "greater_than_or_equal", (a, b) => CompareValues(a, b) >= 0 },
            { "less_than", (a, b) => CompareValues(a, b) < 0 },
            { "less_than_or_equal", (a, b) => CompareValues(a, b) <= 0 },

            { "contains", (a, b) =>
                {
                    List<object> listA = a as List<object>, listB = b as List<object>;

                    if (listA != null && listB != null)
                        return listB.Any(x => Includes(listA, x)); // any overlap
                    if (listA != null)
                        return Includes(listA, b);
                    if (a is string)
                        return ((string)a).IndexOf(ToText(b), StringComparison.Ordinal) != -1;
                    return false;
                }
            },

            { "not_contains", (a, b) =>
                {
                    List<object> listA = a as List<object>, listB = b as List<object>;

                    if (listA != null && listB != null)
                        return listB.All(x => !Includes(listA, x)); // no overlap
                    if (listA != null)
                        return !Includes(listA, b);
                    if (a is string)
                        return ((string)a).IndexOf(ToText(b), StringComparison.Ordinal) == -1;
                    return false;
                }
            },

            { "starts_with", (a, b) => a is string && ((string)a).StartsWith(ToText(b), StringComparison.Ordinal) },
            { "ends_with", (a, b) => a is string && ((string)a).EndsWith(ToText(b), StringComparison.Ordinal) },

            { "empty", (a, b) =>
                {
                    List<object> listA = a as List<object>;

                    if (listA != null) return listA.Count == 0;
                    return a == null || (a as string) == string.Empty;
                }
            },

            { "not_empty", (a, b) => !Operators["empty"](a, b) }
        };

        private readonly JsonArray _rootSets;
        private readonly JsonObject _values;
        private readonly List<JsonNode> _fields = new List<JsonNode>();
        private readonly Dictionary<string, JsonNode> _nodesById = new Dictionary<string, JsonNode>();
        private readonly HashSet<JsonNode> _inProgress = new HashSet<JsonNode>(); // fields whose state is being determined, for rules that check each other's state

        // per field or field set: the fields whose rules set its visible, disabled or required state. When rules of more than one field set the same state,
        // the browser's outcome depends on which of them the user changed last, so the server can't know it
        private readonly Dictionary<JsonNode, HashSet<JsonNode>> _visibleOwners = new Dictionary<JsonNode, HashSet<JsonNode>>();
        private readonly Dictionary<JsonNode, HashSet<JsonNode>> _disabledOwners = new Dictionary<JsonNode, HashSet<JsonNode>>();
        private readonly Dictionary<JsonNode, HashSet<JsonNode>> _requiredOwners = new Dictionary<JsonNode, HashSet<JsonNode>>();
        private HashSet<JsonNode> _skippedSections;
        private JsonNode _scope;     // the values of the field being determined: the root values or its repeat item
        private JsonNode _repeatSet; // the repeatable field set of the field being determined, or null

        /// <param name="rootSets">The root sections or field sets of the definition.</param>
        /// <param name="values">The submitted values.</param>
        public RuleEvaluator(JsonArray rootSets, JsonObject values)
        {
            _rootSets = rootSets;
            _values = values;
            _scope = values;

            foreach (JsonNode node in rootSets)
            {
                _fields.AddRange(GetFields(node));
                CollectNodes(node, _nodesById);
            }

            foreach (JsonNode field in _fields)
            {
                foreach (JsonNode ruleCase in Children(field, "ruleCases"))
                {
                    foreach (JsonNode action in Children(ruleCase, "actions"))
                    {
                        string actionId = Str(action, "runtimeActionId");
                        JsonNode target = GetActionTarget(action, field);

                        if (actionId == "show" || actionId == "hide")
                            AddOwner(_visibleOwners, target, field);
                        else if (actionId == "disable" || actionId == "enable")
                            AddOwner(_disabledOwners, target, field);
                        else if (actionId == "required" || actionId == "optional")
                            AddOwner(_requiredOwners, target, field);
                    }
                }
            }
        }

        /// <summary>
        /// Gets the state of a field or field set: its definition, changed by the show, hide, enable, disable, required and optional actions
        /// of the rule cases that match, for the field (set) itself or one of its field sets.
        /// </summary>
        /// <param name="field">The field or field set (JSON node).</param>
        /// <param name="scope">The values the field reads from: the root values or its repeat item.</param>
        public FieldState GetState(JsonNode field, JsonNode scope)
        {
            var visible = new Dictionary<JsonNode, bool?>(); // set by a rule, per field or field set
            var disabled = new Dictionary<JsonNode, bool?>();
            bool? required = Bool(field, "required");

            if (!_inProgress.Contains(field)) // a rule that (indirectly) checks this field's own state gets its definition
            {
                JsonNode previousScope = _scope, previousRepeatSet = _repeatSet;

                _inProgress.Add(field);
                _scope = scope;
                _repeatSet = GetRepeatSet(field);

                foreach (JsonNode currentField in _fields)
                {
                    foreach (JsonNode ruleCase in Children(currentField, "ruleCases"))
                    {
                        if (!EvaluateCase(ruleCase))
                            continue;

                        bool mayHaveStopped = false;

                        foreach (JsonNode action in Children(ruleCase, "actions"))
                        {
                            string actionId = Str(action, "runtimeActionId") ?? string.Empty;
                            JsonNode target = GetActionTarget(action, currentField);
                            bool? outcome = mayHaveStopped ? (bool?)null : true;

                            if (IsSelfOrParent(target, field))
                            {
                                if (actionId == "show" || actionId == "hide")
                                    visible[target] = (actionId == "show") ? outcome : !outcome;
                                else if (actionId == "disable" || actionId == "enable")
                                    disabled[target] = (actionId == "disable") ? outcome : !outcome;
                                else if (actionId == "required" || actionId == "optional")
                                    required = (actionId == "required") ? outcome : !outcome;
                            }

                            if (!DirectActions.Contains(actionId))
                                mayHaveStopped = true;
                        }
                    }
                }

                _scope = previousScope;
                _repeatSet = previousRepeatSet;
                _inProgress.Remove(field);
            }

            var requiredOwners = new HashSet<JsonNode>(); // the required and optional actions on the field or its field sets all set the field's required flag

            for (JsonNode node = field; node != null; node = GetParent(node))
            {
                if (_requiredOwners.ContainsKey(node))
                    requiredOwners.UnionWith(_requiredOwners[node]);
            }

            var state = new FieldState { Required = (requiredOwners.Count > 1) ? null : required, Skipped = GetSkippedSections().Contains(GetSection(field)) };
            state.Visible = true;
            state.Disabled = false;

            for (JsonNode node = field; node != null; node = GetParent(node)) // hidden or disabled when the field or one of its field sets is
            {
                bool? nodeVisible = HasMoreOwners(_visibleOwners, node) ? null : visible.ContainsKey(node) ? visible[node] : Bool(node, "visible", true),
                    nodeDisabled = HasMoreOwners(_disabledOwners, node) ? null : disabled.ContainsKey(node) ? disabled[node] : Bool(node, "disabled");

                if (Str(node, "type") != "Section") // a section's visible state is just the current page
                    state.Visible = Combine(state.Visible, nodeVisible, false);

                state.Disabled = Combine(state.Disabled, nodeDisabled, true);
            }

            return state;
        }

        private static void AddOwner(Dictionary<JsonNode, HashSet<JsonNode>> owners, JsonNode target, JsonNode owner)
        {
            if (!owners.ContainsKey(target))
                owners[target] = new HashSet<JsonNode>();

            owners[target].Add(owner);
        }

        private static bool HasMoreOwners(Dictionary<JsonNode, HashSet<JsonNode>> owners, JsonNode target)
        {
            return owners.ContainsKey(target) && owners[target].Count > 1;
        }

        // the deciding value wins, then unknown
        private static bool? Combine(bool? current, bool? value, bool decidingValue)
        {
            if (current == decidingValue || value == decidingValue)
                return decidingValue;

            return (current == null || value == null) ? (bool?)null : !decidingValue;
        }

        // the sections a matching show_section rule jumps over, or that come after a matching end_form rule
        private HashSet<JsonNode> GetSkippedSections()
        {
            if (_skippedSections != null)
                return _skippedSections;

            List<JsonNode> sections = _rootSets.Where(node => Str(node, "type") == "Section").ToList();
            JsonNode previousScope = _scope, previousRepeatSet = _repeatSet;

            _skippedSections = new HashSet<JsonNode>();
            _scope = _values; // the navigation rules read the root values
            _repeatSet = null;

            for (int index = 0; index < sections.Count; index++)
            {
                foreach (JsonNode field in GetFields(sections[index]))
                {
                    foreach (JsonNode ruleCase in Children(field, "ruleCases"))
                    {
                        if (!EvaluateCase(ruleCase))
                            continue;

                        int from = (Str(ruleCase, "runVisibility") == "section_hidden") ? 0 : index; // also runs from other pages, so it may jump before the user gets here

                        foreach (JsonNode action in Children(ruleCase, "actions"))
                        {
                            string actionId = Str(action, "runtimeActionId");
                            int to;

                            if (actionId == "end_form")
                                to = sections.Count;
                            else if (actionId == "show_section")
                                to = sections.FindIndex(section => Str(section, "id") == Str(action, "value"));
                            else
                                continue;

                            for (int skipped = from + 1; skipped < to; skipped++) // the sections jumped over (none for a jump back)
                                _skippedSections.Add(sections[skipped]);
                        }
                    }
                }
            }

            _scope = previousScope;
            _repeatSet = previousRepeatSet;

            return _skippedSections;
        }

        // like the actions: the field set the action targets, or the field the rule case belongs to
        private JsonNode GetActionTarget(JsonNode action, JsonNode currentField)
        {
            string targetFieldSetId = Str(action, "targetFieldSetId");
            JsonNode target;

            if (!string.IsNullOrEmpty(targetFieldSetId) && _nodesById.TryGetValue(targetFieldSetId, out target))
                return target;

            return currentField;
        }

        // RuleEngine.js: #evaluateCase
        private bool EvaluateCase(JsonNode ruleCase)
        {
            List<JsonNode> groups = Children(ruleCase, "ruleGroups");

            if (groups.Count == 0) return true;

            bool result = false;

            for (int index = 0; index < groups.Count; index++)
            {
                bool matched = EvaluateGroup(groups[index]);

                if (index == 0)
                {
                    result = matched;
                }
                else
                {
                    string op = Str(groups[index - 1], "logicalOperator") ?? "AND";
                    result = (op == "OR") ? (result || matched) : (result && matched);
                }
            }

            return result;
        }

        // RuleEngine.js: #evaluateGroup
        private bool EvaluateGroup(JsonNode group)
        {
            List<JsonNode> rules = Children(group, "rules");

            if (rules.Count == 0) return false;

            bool result = false;

            for (int index = 0; index < rules.Count; index++)
            {
                bool matched = EvaluateRule(rules[index]);

                if (index == 0)
                {
                    result = matched;
                }
                else
                {
                    // operator that combines rules[index - 1] with rules[index]
                    string op = Str(rules[index - 1], "logicalOperator") ?? "AND";
                    result = (op == "OR") ? (result || matched) : (result && matched);
                }
            }

            return result;
        }

        // RuleEngine.js: #evaluateRule, with getModelValue reading the submitted values and the states from GetState
        private bool EvaluateRule(JsonNode rule)
        {
            string comparisonOperator = Str(rule, "comparisonOperator");

            if (Str(rule, "sourceId") == null || comparisonOperator == null)
                return false;

            JsonNode target = GetRuleTarget(rule);
            if (target == null)
                return false;

            bool isValueOperator = Operators.ContainsKey(comparisonOperator);
            object valueToCheck;

            if (isValueOperator)
            {
                int inputType = Int(target, "inputType") ?? 0;

                if (inputType == InputCheckBox || inputType == InputSwitch)
                {
                    List<object> arrVal = GetModelValue(target, null) as List<object>;

                    if (arrVal != null)
                    {
                        if (Bool(target["componentSettings"], "range"))
                        {
                            int index = Bool(rule, "isRangeEnd") ? 1 : 0;
                            valueToCheck = (index < arrVal.Count) ? arrVal[index] : null;
                        }
                        else
                            valueToCheck = arrVal;
                    }
                    else
                    {
                        // first filter all checked options, then either take the value (if set), otherwise the name
                        valueToCheck = Children(target, "options")
                            .Where(opt => IsTruthy(GetModelValue(opt, target)))
                            .Select(opt => (opt["value"] != null) ? ToValue(opt["value"]) : Str(opt, "name"))
                            .Where(v => v != null)
                            .ToList();
                    }
                }
                else
                {
                    valueToCheck = GetModelValue(target, null);
                }

                return Operators[comparisonOperator](valueToCheck, ToValue(rule["value"]));
            }
            else
            {
                JsonNode targetScope = GetScope(target);
                FieldState state = GetState(target, targetScope);
                bool visible = state.Visible ?? HasKey(targetScope, GetKey(target)), // unknown: the submitted key tells
                    disabled = (state.Disabled == true),
                    required = (state.Required == true);

                var propMap = new Dictionary<string, Tuple<bool, bool>>
                {
                    { "visible", Tuple.Create(visible, true) },
                    { "disabled", Tuple.Create(disabled, true) },
                    { "required", Tuple.Create(required, true) },
                    { "hidden", Tuple.Create(visible, false) },
                    { "enabled", Tuple.Create(disabled, false) },
                    { "optional", Tuple.Create(required, false) }
                };
                Tuple<bool, bool> property;

                return propMap.TryGetValue(comparisonOperator, out property) && property.Item1 == property.Item2;
            }
        }

        // RuleEngine.js: #getRuleTarget, with the fields of the definition
        private JsonNode GetRuleTarget(JsonNode rule)
        {
            string sourceId = Str(rule, "sourceId");

            if (sourceId == null) return null;

            return _fields.FirstOrDefault(field => Str(field, "id") == sourceId);
        }

        // DataBinder.getModelValue: the value at the binding key (or name); an option without its own key uses its field's key
        private object GetModelValue(JsonNode item, JsonNode field)
        {
            string key = GetKey(item);

            if (string.IsNullOrEmpty(key) && field != null)
                key = GetKey(field);

            if (string.IsNullOrEmpty(key))
                return null;

            return ToValue(GetNode(GetScope(field ?? item), key));
        }

        // the field being determined reads from its own repeat item; a field in the same repeatable set does too, any other field from the root values
        // (a field in another repeatable set from its first item, the original, as the client reads it)
        private JsonNode GetScope(JsonNode field)
        {
            JsonNode repeatSet = GetRepeatSet(field);

            if (repeatSet == null)
                return _values;

            if (repeatSet == _repeatSet)
                return _scope;

            JsonArray items = _values[Str(repeatSet, "id") ?? string.Empty] as JsonArray;
            return (items != null && items.Count > 0) ? items[0] : null;
        }

        // --- comparing values ---

        private static bool Includes(List<object> list, object value)
        {
            return list.Any(item => Same(item, value));
        }

        // like ===: numbers by value, text by text, true and false; a number never equals its text
        private static bool Same(object a, object b)
        {
            if (a == null || b == null)
                return a == b;

            return a.GetType() == b.GetType() && a.Equals(b);
        }

        // like JavaScript's < and >: a list by its number of items, two texts as text, anything else as numbers ("18" counts as 18);
        // null when there's no number to compare (NaN in JavaScript)
        private static int? CompareValues(object a, object b)
        {
            List<object> listA = a as List<object>;

            if (listA != null)
                a = (double)listA.Count;

            if (a is string && b is string)
                return string.CompareOrdinal((string)a, (string)b);

            double? numberA = ToNumber(a),
                numberB = ToNumber(b);

            if (numberA == null || numberB == null)
                return null;

            return numberA.Value.CompareTo(numberB.Value);
        }

        private static double? ToNumber(object value)
        {
            if (value is double)
                return (double)value;

            if (value is bool)
                return (bool)value ? 1 : 0;

            if (value == null)
                return 0;

            string text = value as string;
            double number;

            if (text != null && text.Trim().Length == 0)
                return 0;

            if (text != null && double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out number))
                return number;

            return null;
        }

        private static bool IsTruthy(object value)
        {
            if (value == null)
                return false;

            if (value is bool)
                return (bool)value;

            if (value is double)
                return (double)value != 0;

            if (value is string)
                return ((string)value).Length > 0;

            return true;
        }

        private static string ToText(object value)
        {
            if (value is double)
                return ((double)value).ToString(CultureInfo.InvariantCulture);

            if (value is bool)
                return (bool)value ? "true" : "false";

            return (value != null) ? value.ToString() : "null";
        }

        // a JSON value as text, a number (double), true or false, a list, or null
        private static object ToValue(JsonNode node)
        {
            if (node == null)
                return null;

            JsonArray array = node as JsonArray;

            if (array != null)
                return array.Select(item => ToValue(item)).ToList();

            JsonValue value = node as JsonValue;

            if (value != null)
            {
                string text;
                bool flag;
                double number;

                if (value.TryGetValue(out text))
                    return text;

                if (value.TryGetValue(out flag))
                    return flag;

                if (value.TryGetValue(out number))
                    return number;
            }

            return node;
        }
    }
}

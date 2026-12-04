using System.Collections.Generic;
using System.Linq;
using System.Text.Json.Nodes;

namespace Componyx.UI
{
    /// <summary>
    /// Reads a Form definition and its values as JSON: properties, child nodes, binding keys and values by (dotted) binding key.
    /// </summary>
    internal static class FormJson
    {
        /// <summary>
        /// Gets a text property, or null when the property is missing or isn't text.
        /// </summary>
        /// <param name="node">The JSON object.</param>
        /// <param name="key">The property name.</param>
        public static string Str(JsonNode node, string key)
        {
            JsonValue value = (node is JsonObject) ? node[key] as JsonValue : null;
            string result;
            return (value != null && value.TryGetValue(out result)) ? result : null;
        }

        /// <summary>
        /// Gets a true/false property, or the default value when the property is missing or isn't true or false.
        /// </summary>
        /// <param name="node">The JSON object.</param>
        /// <param name="key">The property name.</param>
        /// <param name="defaultValue">The value when the property is missing.</param>
        public static bool Bool(JsonNode node, string key, bool defaultValue = false)
        {
            JsonValue value = (node is JsonObject) ? node[key] as JsonValue : null;
            bool result;
            return (value != null && value.TryGetValue(out result)) ? result : defaultValue;
        }

        /// <summary>
        /// Gets a whole number property, or null when the property is missing or isn't a whole number.
        /// </summary>
        /// <param name="node">The JSON object.</param>
        /// <param name="key">The property name.</param>
        public static int? Int(JsonNode node, string key)
        {
            JsonValue value = (node is JsonObject) ? node[key] as JsonValue : null;
            int result;
            return (value != null && value.TryGetValue(out result)) ? result : (int?)null;
        }

        /// <summary>
        /// Gets a number property, or null when the property is missing or isn't a number.
        /// </summary>
        /// <param name="node">The JSON object.</param>
        /// <param name="key">The property name.</param>
        public static double? Dbl(JsonNode node, string key)
        {
            JsonValue value = (node is JsonObject) ? node[key] as JsonValue : null;
            double result;
            return (value != null && value.TryGetValue(out result)) ? result : (double?)null;
        }

        /// <summary>
        /// Gets the field sets of a form, section or field set, including the nested ones (clones of a repeated set are left out, the original stands for them).
        /// </summary>
        public static List<JsonNode> GetFieldSets(IEnumerable<JsonNode> nodes)
        {
            var fieldSets = new List<JsonNode>();

            foreach (JsonNode node in nodes)
            {
                if (Str(node, "repeatGroupId") != null)
                    continue;

                if (Str(node, "type") == "FieldSet")
                    fieldSets.Add(node);

                fieldSets.AddRange(GetFieldSets(Children(node, "fieldSets")));
            }

            return fieldSets;
        }

        /// <summary>
        /// Gets the fields of a form, section or field set, including the nested ones (clones of a repeated set are left out, the original stands for them).
        /// </summary>
        public static List<JsonNode> GetFields(JsonNode node)
        {
            var fields = new List<JsonNode>();

            if (Str(node, "repeatGroupId") != null)
                return fields;

            if (Str(node, "type") == "Field")
            {
                fields.Add(node);
                return fields;
            }

            fields.AddRange(Children(node, "fields")); // own fields first, then those of nested field sets, like Form.getFields

            foreach (JsonNode fieldSet in Children(node, "fieldSets"))
                fields.AddRange(GetFields(fieldSet));

            return fields;
        }

        /// <summary>
        /// Collects the sections, field sets and fields of the node and its nested nodes by id.
        /// Clones of a repeated set are left out, the original stands for them.
        /// </summary>
        /// <param name="node">The node to start from.</param>
        /// <param name="nodesById">The collection the nodes are added to.</param>
        public static void CollectNodes(JsonNode node, Dictionary<string, JsonNode> nodesById)
        {
            string id = Str(node, "id");

            if (id != null && Str(node, "repeatGroupId") == null) // a clone shares its rules with the original
                nodesById[id] = node;

            foreach (JsonNode child in ChildNodes(node))
                CollectNodes(child, nodesById);
        }

        /// <summary>
        /// Gets a value indicating whether the node is the field itself or one of the field sets (or the section) it's in.
        /// </summary>
        public static bool IsSelfOrParent(JsonNode target, JsonNode field)
        {
            for (JsonNode node = field; node != null; node = GetParent(node))
            {
                if (node == target)
                    return true;
            }

            return false;
        }

        /// <summary>
        /// Gets the section the field is in, or null when the form has no sections.
        /// </summary>
        public static JsonNode GetSection(JsonNode field)
        {
            JsonNode root = field;

            while (GetParent(root) != null)
                root = GetParent(root);

            return (Str(root, "type") == "Section") ? root : null;
        }

        /// <summary>
        /// Gets the nearest repeatable field set the node is in, also through layout field sets, or null.
        /// </summary>
        public static JsonNode GetRepeatSet(JsonNode node)
        {
            for (JsonNode parent = GetParent(node); parent != null; parent = GetParent(parent))
            {
                if (Str(parent, "type") == "FieldSet" && Bool(parent, "repeatable"))
                    return parent;
            }

            return null;
        }

        /// <summary>
        /// Gets the items of an array property, without null items.
        /// </summary>
        public static List<JsonNode> Children(JsonNode node, string key)
        {
            JsonArray children = (node is JsonObject) ? node[key] as JsonArray : null;
            return (children != null) ? children.Where(child => child != null).ToList() : new List<JsonNode>();
        }

        /// <summary>
        /// Gets the nested field sets and then the fields of a section or field set, like the Form renders them.
        /// </summary>
        public static List<JsonNode> ChildNodes(JsonNode node)
        {
            return Children(node, "fieldSets").Concat(Children(node, "fields")).ToList();
        }

        /// <summary>
        /// Gets the section, field set or field that contains the node (the node sits in its "fieldSets" or "fields" array), or null for a root node.
        /// </summary>
        public static JsonNode GetParent(JsonNode node)
        {
            JsonNode list = node.Parent;
            return (list != null) ? list.Parent : null;
        }

        /// <summary>
        /// Gets the key a field or option stores its value under: its binding key, or else its name.
        /// </summary>
        public static string GetKey(JsonNode node)
        {
            string key = Str(node, "bindingKey");
            return string.IsNullOrEmpty(key) ? Str(node, "name") : key;
        }

        /// <summary>
        /// Gets the value at a (dotted) binding key, e.g. "address.city", or null when it's not there.
        /// </summary>
        public static JsonNode GetNode(JsonNode scope, string key)
        {
            JsonNode node = scope;

            foreach (string part in (key ?? string.Empty).Split('.'))
            {
                JsonObject obj = node as JsonObject;
                node = (obj != null) ? obj[part] : null;
            }

            return node;
        }

        /// <summary>
        /// Gets a value indicating whether the (dotted) binding key is there, also when its value is null.
        /// </summary>
        public static bool HasKey(JsonNode scope, string key)
        {
            JsonNode node = scope;

            foreach (string part in (key ?? string.Empty).Split('.'))
            {
                JsonObject obj = node as JsonObject;

                if (obj == null || !obj.ContainsKey(part))
                    return false;

                node = obj[part];
            }

            return true;
        }
    }
}

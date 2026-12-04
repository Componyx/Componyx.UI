namespace Componyx.UI
{
    /// <summary>
    /// The state of a field after the rules ran with the submitted values. A null value means the server can't know it:
    /// the action that sets it comes after an action that may wait for a confirmation or a server call,
    /// or rules of more than one field set it, so the outcome depends on which the user changed last.
    /// </summary>
    internal class FieldState
    {
        public bool? Visible { get; set; }
        public bool? Disabled { get; set; }
        public bool? Required { get; set; }

        /// <summary>
        /// Gets or sets a value indicating whether a rule jumped over the field's section (show_section) or ended the form before it (end_form).
        /// </summary>
        public bool Skipped { get; set; }

        /// <summary>
        /// Gets a value indicating whether the field was active (shown and enabled) when the form was submitted.
        /// </summary>
        /// <param name="present">A value indicating whether the field's key was submitted; it decides when the state is unknown.</param>
        public bool IsActive(bool present)
        {
            if (Skipped || Visible == false || Disabled == true)
                return false;

            if (Visible == null || Disabled == null)
                return present; // the browser only submits the keys of active fields

            return true;
        }
    }
}

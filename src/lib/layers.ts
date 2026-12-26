/** Stacking layers of the dialogs and the lists that drop down from a field, in one place (walk W7-1, 26 Dec 2026:
 *  Create reservation's unit list opened on layer 75, behind its dialog on 80, so no unit could be clicked).
 *  A dropped-down list always sits above every dialog, the "over" layer and confirmations included. */
export const DIALOG_LAYER = 60;
/** A dialog opened over another one or over the drawer (Modal layer="over"), and ConfirmDialog. */
export const DIALOG_OVER_LAYER = 80;
/** Floating (DataTableParts) and every picker built on it: Select, UnitPicker, table filters, View as. */
export const ABOVE_DIALOGS_LAYER = 85;

/**
 * Mastercopy Schedule Google Sheet Configuration
 *
 * User connects their actual Google Sheet by pasting the link.
 * Once connected, the app locks to the user's pasted sheet as the Mastercopy Schedule.
 */

export interface ClinicSpreadsheetConfig {
  defaultSpreadsheetId: string;
  defaultSpreadsheetName: string;
  defaultTabTitle: string;
  getSheetUrl: (id?: string) => string;
}

export const CLINIC_SHEET_CONFIG: ClinicSpreadsheetConfig = {
  defaultSpreadsheetId: '',
  defaultSpreadsheetName: 'Mastercopy Schedule',
  defaultTabTitle: 'Nov',
  getSheetUrl: (id?: string) =>
    id ? `https://docs.google.com/spreadsheets/d/${id}/edit` : '',
};

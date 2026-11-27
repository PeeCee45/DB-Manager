// MySQL column types that get a picker
export function isDateColumn(type: string) {
  return type === "date" || type === "datetime" || type === "timestamp";
}

// Converts a MySQL date string to the format the browser picker expects.
// Returns null when the picker cannot show it exactly (zero dates, microseconds, invalid text).
export function toPickerValue(type: string, value: string): string | null {
  if (value === "") return "";
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?$/);
  if (!match) return null;

  const [, year, month, day, hour, minute, second = "00", fraction = ""] = match;
  if ((type === "date") !== (hour === undefined)) return null;

  // Reject dates that do not exist, such as 2026-02-30
  const date = new Date(0);
  date.setUTCFullYear(Number(year), Number(month) - 1, Number(day));
  if (Number(year) === 0 || date.getUTCMonth() !== Number(month) - 1 || date.getUTCDate() !== Number(day)) return null;

  if (type === "date") return value;
  if (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return null;

  // The picker holds milliseconds at most
  const digits = fraction.replace(/0+$/, "");
  if (digits.length > 3) return null;
  return `${year}-${month}-${day}T${hour}:${minute}:${second}${digits ? `.${digits}` : ""}`;
}

export function fromPickerValue(type: string, value: string): string {
  if (value === "" || type === "date") return value;
  const text = value.replace("T", " ");
  // Browsers leave out the seconds when they are zero
  return text.length === 16 ? `${text}:00` : text;
}

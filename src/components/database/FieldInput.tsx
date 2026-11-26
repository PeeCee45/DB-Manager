"use client";

export interface Column {
  name: string;
  type: string;
  nullable: string;
  key: string;
  default: string | null;
  extra: string;
  enumValues: string[] | null;
}

interface FieldInputProps {
  column: Column;
  // undefined = leave the column out of the query (database default), null = SQL NULL
  value: string | null | undefined;
  onChange: (value: string | null | undefined) => void;
  // What to go back to when the NULL box is unticked
  restoreValue?: string;
  allowDefault?: boolean;
  placeholder?: string;
  disabled?: boolean;
}

// Prefixes keep real enum values (even "NULL" or "") apart from the special options
const NULL_OPTION = "null";
const DEFAULT_OPTION = "default";
const VALUE_PREFIX = "value:";

export default function FieldInput({ column, value, onChange, restoreValue, allowDefault, placeholder, disabled }: FieldInputProps) {
  const nullable = column.nullable === "YES";

  if (column.enumValues) {
    // Keep a stored value that is not in the enum list visible instead of silently showing another one
    const options = typeof value === "string" && !column.enumValues.includes(value)
      ? [value, ...column.enumValues]
      : column.enumValues;
    const selected = value === undefined ? DEFAULT_OPTION : value === null ? NULL_OPTION : VALUE_PREFIX + value;

    return (
      <select
        className="input-field bg-white disabled:bg-slate-100"
        aria-label={column.name}
        disabled={disabled}
        value={selected}
        onChange={e => {
          const next = e.target.value;
          if (next === DEFAULT_OPTION) onChange(undefined);
          else if (next === NULL_OPTION) onChange(null);
          else onChange(next.slice(VALUE_PREFIX.length));
        }}
      >
        {allowDefault && <option value={DEFAULT_OPTION}>— Default —</option>}
        {nullable && <option value={NULL_OPTION}>NULL</option>}
        {options.map(option => (
          <option key={option} value={VALUE_PREFIX + option}>{option === "" ? "(empty string)" : option}</option>
        ))}
      </select>
    );
  }

  const isNull = value === null;

  return (
    <div className="flex items-center gap-3">
      <input
        className="input-field disabled:bg-slate-100"
        aria-label={column.name}
        placeholder={isNull ? "NULL" : placeholder}
        disabled={disabled || isNull}
        value={value ?? ""}
        onChange={e => onChange(e.target.value)}
      />
      {nullable && (
        <label className="flex items-center gap-1 text-xs text-slate-500 select-none">
          <input
            type="checkbox"
            checked={isNull}
            disabled={disabled}
            onChange={e => onChange(e.target.checked ? null : restoreValue)}
          />
          NULL
        </label>
      )}
    </div>
  );
}

"use client";

import { useState } from "react";
import { fromPickerValue, isDateColumn, toPickerValue } from "@/lib/dates";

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
  const isDate = isDateColumn(column.type);
  // Start in text mode if the picker cannot show the current value
  const [textMode, setTextMode] = useState(() => isDate && typeof value === "string" && toPickerValue(column.type, value) === null);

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
  const showPicker = isDate && !textMode;
  const pickerValue = isDate ? toPickerValue(column.type, value ?? "") : null;

  return (
    <div className="flex items-center gap-3">
      {showPicker ? (
        <input
          type={column.type === "date" ? "date" : "datetime-local"}
          className="input-field disabled:bg-slate-100"
          aria-label={column.name}
          // Show seconds, and milliseconds when the value has them
          step={column.type === "date" ? undefined : pickerValue?.includes(".") ? 0.001 : 1}
          max={column.type === "date" ? "9999-12-31" : "9999-12-31T23:59:59"}
          disabled={disabled || isNull}
          value={pickerValue ?? ""}
          onChange={e => onChange(fromPickerValue(column.type, e.target.value))}
        />
      ) : (
        <input
          className="input-field disabled:bg-slate-100"
          aria-label={column.name}
          placeholder={isNull ? "NULL" : placeholder || (isDate ? (column.type === "date" ? "YYYY-MM-DD" : "YYYY-MM-DD HH:MM:SS") : "")}
          disabled={disabled || isNull}
          value={value ?? ""}
          onChange={e => onChange(e.target.value)}
        />
      )}
      {isDate && (
        <button
          type="button"
          className="text-xs text-primary-600 hover:underline whitespace-nowrap disabled:text-slate-400 disabled:no-underline"
          // Switching to the picker would hide a value it cannot show
          disabled={disabled || isNull || (textMode && pickerValue === null)}
          title={textMode && pickerValue === null ? "The picker cannot show this value" : undefined}
          onClick={() => setTextMode(!textMode)}
        >
          {textMode ? "Use picker" : "Type text"}
        </button>
      )}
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

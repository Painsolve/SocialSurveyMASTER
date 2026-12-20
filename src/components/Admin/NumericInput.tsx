import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export interface NumericRuleOptions {
  label?: string;
  min?: number;
  max?: number;
  integer?: boolean;
  allowEmpty?: boolean;
}

export interface NumericValidationResult {
  valid: boolean;
  parsed: number | null;
  error: string | null;
}

export function validateNumericDraft(
  rawInput: string,
  options: NumericRuleOptions = {}
): NumericValidationResult {
  const { label, min, max, integer = true, allowEmpty = false } = options;
  const fieldName = label || 'This value';
  const trimmed = rawInput.trim();

  if (trimmed === '') {
    if (allowEmpty) {
      return { valid: true, parsed: null, error: null };
    }
    return { valid: false, parsed: null, error: `${fieldName} cannot be blank.` };
  }

  if (trimmed === '-' || trimmed === '.' || trimmed === '-.') {
    return { valid: false, parsed: null, error: `${fieldName} must be a valid number.` };
  }

  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) {
    return { valid: false, parsed: null, error: `${fieldName} must be a valid number.` };
  }

  if (integer && !Number.isInteger(parsed)) {
    return { valid: false, parsed: null, error: `${fieldName} must be a whole number.` };
  }

  if (min !== undefined && parsed < min) {
    return {
      valid: false,
      parsed: null,
      error:
        max !== undefined
          ? `${fieldName} must be between ${min} and ${max}.`
          : `${fieldName} must be at least ${min}.`,
    };
  }

  if (max !== undefined && parsed > max) {
    return {
      valid: false,
      parsed: null,
      error:
        min !== undefined
          ? `${fieldName} must be between ${min} and ${max}.`
          : `${fieldName} cannot exceed ${max}.`,
    };
  }

  return { valid: true, parsed, error: null };
}

interface FieldEntryState {
  error: string | null;
  dirty: boolean;
}

export interface NumericScopeController {
  registerField: (id: string, state: FieldEntryState) => void;
  unregisterField: (id: string) => void;
  hasErrors: boolean;
  hasDirtyInvalid: boolean;
  getFirstError: () => string | null;
  validateOrNotify: (onNotify: (msg: string, type?: 'success' | 'info' | 'error') => void) => boolean;
}

const NumericScopeContext = createContext<NumericScopeController | null>(null);

export function useNumericValidationScope(): NumericScopeController {
  const entriesRef = useRef<Map<string, FieldEntryState>>(new Map());
  const [status, setStatus] = useState<{ hasErrors: boolean; hasDirtyInvalid: boolean }>({
    hasErrors: false,
    hasDirtyInvalid: false,
  });

  const syncStatus = useCallback(() => {
    let hasErrors = false;
    let hasDirtyInvalid = false;
    for (const entry of entriesRef.current.values()) {
      if (entry.error) {
        hasErrors = true;
        if (entry.dirty) hasDirtyInvalid = true;
      }
    }
    setStatus((prev) =>
      prev.hasErrors === hasErrors && prev.hasDirtyInvalid === hasDirtyInvalid
        ? prev
        : { hasErrors, hasDirtyInvalid }
    );
  }, []);

  const registerField = useCallback(
    (id: string, state: FieldEntryState) => {
      const prev = entriesRef.current.get(id);
      if (prev && prev.error === state.error && prev.dirty === state.dirty) return;
      entriesRef.current.set(id, state);
      syncStatus();
    },
    [syncStatus]
  );

  const unregisterField = useCallback(
    (id: string) => {
      if (entriesRef.current.delete(id)) {
        syncStatus();
      }
    },
    [syncStatus]
  );

  const getFirstError = useCallback((): string | null => {
    for (const entry of entriesRef.current.values()) {
      if (entry.error) return entry.error;
    }
    return null;
  }, []);

  const validateOrNotify = useCallback(
    (onNotify: (msg: string, type?: 'success' | 'info' | 'error') => void): boolean => {
      const firstError = getFirstError();
      if (firstError) {
        onNotify(firstError, 'error');
        return false;
      }
      return true;
    },
    [getFirstError]
  );

  return useMemo(
    () => ({
      registerField,
      unregisterField,
      hasErrors: status.hasErrors,
      hasDirtyInvalid: status.hasDirtyInvalid,
      getFirstError,
      validateOrNotify,
    }),
    [registerField, unregisterField, status.hasErrors, status.hasDirtyInvalid, getFirstError, validateOrNotify]
  );
}

export function NumericScopeProvider({
  scope,
  children,
}: {
  scope: NumericScopeController;
  children: ReactNode;
}) {
  return <NumericScopeContext.Provider value={scope}>{children}</NumericScopeContext.Provider>;
}

export interface NumericInputProps {
  value: number | null | undefined;
  onChangeValue: (val: number) => void;
  onEmpty?: () => void;
  allowEmpty?: boolean;
  min?: number;
  max?: number;
  integer?: boolean;
  label?: string;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  title?: string;
  resetToken?: string | number;
  onRawChange?: (raw: string) => void;
}

function formatNumericValue(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '';
  return String(val);
}

export default function NumericInput({
  value,
  onChangeValue,
  onEmpty,
  allowEmpty = false,
  min,
  max,
  integer = true,
  label,
  disabled = false,
  placeholder,
  className = '',
  title,
  resetToken,
  onRawChange,
}: NumericInputProps) {
  const fieldId = useId();
  const scope = useContext(NumericScopeContext);

  const [draft, setDraft] = useState<string>(() => formatNumericValue(value));
  const lastSyncedValueRef = useRef<number | null | undefined>(value);
  const lastResetTokenRef = useRef<string | number | undefined>(resetToken);

  useEffect(() => {
    const tokenChanged = resetToken !== lastResetTokenRef.current;
    const valueChanged = value !== lastSyncedValueRef.current;
    if (tokenChanged || valueChanged) {
      lastResetTokenRef.current = resetToken;
      lastSyncedValueRef.current = value;
      setDraft(formatNumericValue(value));
    }
  }, [value, resetToken]);

  const effectiveDraft = useMemo(() => {
    if (resetToken !== lastResetTokenRef.current || value !== lastSyncedValueRef.current) {
      return formatNumericValue(value);
    }
    return draft;
  }, [draft, value, resetToken]);

  const validation = useMemo(
    () => validateNumericDraft(effectiveDraft, { label, min, max, integer, allowEmpty }),
    [effectiveDraft, label, min, max, integer, allowEmpty]
  );

  useEffect(() => {
    if (!scope) return;
    if (disabled) {
      scope.unregisterField(fieldId);
      return;
    }
    const baseline = formatNumericValue(value);
    scope.registerField(fieldId, {
      error: validation.error,
      dirty: !validation.valid && effectiveDraft !== baseline,
    });
  }, [scope, fieldId, disabled, validation.error, validation.valid, effectiveDraft, value]);

  useEffect(() => {
    return () => {
      scope?.unregisterField(fieldId);
    };
  }, [scope, fieldId]);

  const allowNegative = min === undefined || min < 0;

  const handleChange = (rawInput: string) => {
    const cleaned = rawInput.replace(/,/g, '').replace(/\s+/g, '');
    const allowedPattern = allowNegative ? /^[0-9.-]*$/ : /^[0-9.]*$/;
    if (!allowedPattern.test(cleaned)) {
      return;
    }

    setDraft(cleaned);
    onRawChange?.(cleaned);

    const nextValidation = validateNumericDraft(cleaned, { label, min, max, integer, allowEmpty });
    if (nextValidation.valid) {
      if (nextValidation.parsed === null) {
        lastSyncedValueRef.current = null;
        onEmpty?.();
      } else {
        lastSyncedValueRef.current = nextValidation.parsed;
        onChangeValue(nextValidation.parsed);
      }
    }
  };

  const showError = !disabled && !validation.valid;

  return (
    <input
      type="text"
      inputMode={integer && !allowNegative ? 'numeric' : 'decimal'}
      disabled={disabled}
      value={effectiveDraft}
      onChange={(e) => handleChange(e.target.value)}
      placeholder={placeholder}
      title={showError ? validation.error ?? title : title}
      aria-invalid={showError || undefined}
      className={`${className} ${
        showError ? '!border-red-500/80 !text-red-300 focus:!border-red-400' : ''
      }`}
    />
  );
}

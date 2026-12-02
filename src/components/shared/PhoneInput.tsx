import React from 'react';
import { cn } from '@/lib/utils';

export function extractTenDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits.slice(0, 10);
}

export function toNormalizedIndianPhone(raw: string): string | null {
  const ten = extractTenDigits(raw);
  if (!ten) return null;
  if (ten.length !== 10) return null;
  return `+91${ten}`;
}

export function isValidIndianPhone(raw: string, required = false): boolean {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return !required;
  const ten = extractTenDigits(raw);
  return /^\d{10}$/.test(ten);
}

export function PhoneInput({
  id,
  value,
  onChange,
  required = false,
  disabled = false,
  placeholder = 'Enter 10-digit mobile number',
  className,
}: {
  id?: string;
  value: string;
  onChange: (normalizedOrDigits: string) => void;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
}) {
  const digitsOnly = extractTenDigits(value);

  const handleInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const clean = extractTenDigits(e.target.value);
    onChange(clean);
  };

  return (
    <div
      className={cn(
        'flex h-11 w-full items-center overflow-hidden rounded-lg border border-border-subtle bg-surface-container-low focus-within:border-primary-container focus-within:bg-surface-white focus-within:ring-2 focus-within:ring-primary-container/20',
        disabled && 'opacity-60 cursor-not-allowed',
        className,
      )}
    >
      <span className="flex h-full items-center gap-1.5 border-r border-border-subtle bg-surface-container px-3 text-xs font-bold text-primary shrink-0 select-none">
        <span>India</span>
        <span>+91</span>
      </span>
      <input
        id={id}
        type="tel"
        inputMode="numeric"
        pattern="[0-9]{10}"
        maxLength={10}
        required={required}
        disabled={disabled}
        value={digitsOnly}
        onChange={handleInput}
        placeholder={placeholder}
        aria-label="Mobile number (10 digits)"
        className="h-full w-full bg-transparent px-3 text-sm font-medium text-text-primary placeholder:text-text-muted focus:outline-none"
      />
    </div>
  );
}

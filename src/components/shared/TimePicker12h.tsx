import { useMemo } from 'react';
import { Clock } from 'lucide-react';
import { Label } from '@/components/ui/label';

interface TimePicker12hProps {
  id: string;
  label: string;
  value: string; // HH:MM (24h)
  onChange: (hhmm24: string) => void;
  error?: string;
}

export function TimePicker12h({ id, label, value, onChange, error }: TimePicker12hProps) {
  const parsed = useMemo(() => {
    const [hStr = '09', mStr = '00'] = (value || '09:00').split(':');
    const h24 = Number(hStr);
    const ampm: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return {
      hour12: String(h12).padStart(2, '0'),
      minute: mStr.padStart(2, '0'),
      ampm,
    };
  }, [value]);

  const emit = (nextHour12: string, nextMin: string, nextAmpm: 'AM' | 'PM') => {
    let h = Number(nextHour12);
    if (nextAmpm === 'AM' && h === 12) h = 0;
    else if (nextAmpm === 'PM' && h < 12) h += 12;
    onChange(`${String(h).padStart(2, '0')}:${nextMin}`);
  };

  const hours = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];
  const minutes = ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'];

  return (
    <div className="space-y-1.5">
      <Label htmlFor={`${id}-hour`} className="flex items-center gap-1.5">
        <Clock className="h-3.5 w-3.5 text-primary-container" />
        <span>{label}</span>
      </Label>
      <div className="grid grid-cols-3 gap-2">
        <select
          id={`${id}-hour`}
          aria-label={`${label} hour`}
          value={parsed.hour12}
          onChange={(e) => emit(e.target.value, parsed.minute, parsed.ampm)}
          className="h-12 rounded-lg border border-[#E0E0E0] bg-surface-container-low px-2.5 text-sm font-semibold text-text-primary focus:border-primary-container focus:bg-surface-white focus:outline-none"
        >
          {hours.map((h) => (
            <option key={h} value={h}>
              {h}
            </option>
          ))}
        </select>
        <select
          id={`${id}-minute`}
          aria-label={`${label} minute`}
          value={minutes.includes(parsed.minute) ? parsed.minute : '00'}
          onChange={(e) => emit(parsed.hour12, e.target.value, parsed.ampm)}
          className="h-12 rounded-lg border border-[#E0E0E0] bg-surface-container-low px-2.5 text-sm font-semibold text-text-primary focus:border-primary-container focus:bg-surface-white focus:outline-none"
        >
          {minutes.map((m) => (
            <option key={m} value={m}>
              :{m}
            </option>
          ))}
        </select>
        <select
          id={`${id}-ampm`}
          aria-label={`${label} AM or PM`}
          value={parsed.ampm}
          onChange={(e) => emit(parsed.hour12, parsed.minute, e.target.value as 'AM' | 'PM')}
          className="h-12 rounded-lg border border-[#E0E0E0] bg-rec-lavender px-2.5 text-sm font-bold text-primary-container focus:border-primary-container focus:outline-none"
        >
          <option value="AM">AM</option>
          <option value="PM">PM</option>
        </select>
      </div>
      {error && <p className="text-xs text-status-rejected">{error}</p>}
    </div>
  );
}

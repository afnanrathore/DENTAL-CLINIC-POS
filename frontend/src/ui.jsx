import { useEffect, useRef, useState } from 'react';
import { api } from './api.js';

export const control = 'w-full rounded-md border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-brand';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const HOUR_CHOICES = [];
for (let hour = 6; hour <= 23; hour += 1) {
  HOUR_CHOICES.push(`${String(hour).padStart(2, '0')}:00`);
  if (hour < 23) HOUR_CHOICES.push(`${String(hour).padStart(2, '0')}:30`);
}
const OPEN_CHOICES = HOUR_CHOICES.filter((time) => time < '23:00');

const DAY_LIST = '(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:-(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun))?(?:, (?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:-(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun))?)*';
const HOURS_SEGMENT = new RegExp(`(${DAY_LIST}) (\\d{2}:\\d{2})-(\\d{2}:\\d{2})(?: & (\\d{2}:\\d{2})-(\\d{2}:\\d{2}))?`, 'y');

function blankTimes() {
  return { start: '09:00', end: '17:00', afternoonStart: '', afternoonEnd: '' };
}

function blankWeek() {
  return WEEKDAYS.map((_, index) => ({ open: index < 6, ...blankTimes() }));
}

function sameTimes(left, right) {
  return left.start === right.start && left.end === right.end && left.afternoonStart === right.afternoonStart && left.afternoonEnd === right.afternoonEnd;
}

function timesFromMatch(match) {
  if (!match || !HOUR_CHOICES.includes(match[2]) || !HOUR_CHOICES.includes(match[3]) || match[3] <= match[2]) return null;
  const times = { start: match[2], end: match[3], afternoonStart: '', afternoonEnd: '' };
  if (!match[4]) return times;
  if (!HOUR_CHOICES.includes(match[4]) || !HOUR_CHOICES.includes(match[5]) || match[5] <= match[4] || match[4] < match[3]) return null;
  return { ...times, afternoonStart: match[4], afternoonEnd: match[5] };
}

function readHours(value) {
  const clean = String(value || '').trim().replace(/[–—]/g, '-').replace(/\s+/g, ' ');
  const fallback = blankWeek();
  if (!clean) return { slots: fallback, readable: true };
  const slots = WEEKDAYS.map(() => ({ open: false, ...blankTimes() }));
  let index = 0;
  let seen = false;
  while (index < clean.length) {
    if (seen) {
      if (!clean.startsWith(', ', index)) return { slots: fallback, readable: false };
      index += 2;
    }
    HOURS_SEGMENT.lastIndex = index;
    const match = HOURS_SEGMENT.exec(clean);
    const times = timesFromMatch(match);
    if (!times) return { slots: fallback, readable: false };
    for (const piece of match[1].split(', ')) {
      const [fromName, toName] = piece.split('-');
      const from = WEEKDAYS.indexOf(fromName);
      const to = toName ? WEEKDAYS.indexOf(toName) : from;
      if (from < 0 || to < from) return { slots: fallback, readable: false };
      for (let day = from; day <= to; day += 1) {
        if (slots[day].open) return { slots: fallback, readable: false };
        slots[day] = { open: true, ...times };
      }
    }
    index = HOURS_SEGMENT.lastIndex;
    seen = true;
  }
  return seen ? { slots, readable: true } : { slots: fallback, readable: false };
}

function writeHours(slots) {
  const groups = [];
  slots.forEach((slot, day) => {
    if (!slot.open) return;
    const last = groups[groups.length - 1];
    if (last && last.to === day - 1 && sameTimes(last, slot)) last.to = day;
    else groups.push({ from: day, to: day, start: slot.start, end: slot.end, afternoonStart: slot.afternoonStart, afternoonEnd: slot.afternoonEnd });
  });
  return groups.map((group) => {
    const days = group.from === group.to ? WEEKDAYS[group.from] : `${WEEKDAYS[group.from]}–${WEEKDAYS[group.to]}`;
    const times = group.afternoonStart
      ? `${group.start}–${group.end} & ${group.afternoonStart}–${group.afternoonEnd}`
      : `${group.start}–${group.end}`;
    return `${days} ${times}`;
  }).join(', ');
}

function laterTime(start) {
  return HOUR_CHOICES.find((time) => time > start);
}

function timeKey(times) {
  return `${times.start}|${times.end}|${times.afternoonStart}|${times.afternoonEnd}`;
}

function timesFromKey(key) {
  const [start, end, afternoonStart, afternoonEnd] = key.split('|');
  return { start, end, afternoonStart, afternoonEnd };
}

function editorFromSlots(slots) {
  const counts = new Map();
  slots.forEach((slot) => {
    if (!slot.open) return;
    const key = timeKey(slot);
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  let shared = '09:00|17:00||';
  let best = 0;
  for (const [key, count] of counts) {
    if (count > best) {
      best = count;
      shared = key;
    }
  }
  const times = timesFromKey(shared);
  const custom = {};
  slots.forEach((slot, index) => {
    if (slot.open && timeKey(slot) !== shared) {
      custom[index] = { start: slot.start, end: slot.end, afternoonStart: slot.afternoonStart, afternoonEnd: slot.afternoonEnd };
    }
  });
  return { days: slots.map((slot) => slot.open), ...times, custom, pinned: Object.keys(custom).map(Number) };
}

function slotsFromEditor(editor) {
  return editor.days.map((open, index) => {
    const own = editor.custom[index];
    const times = own || editor;
    return { open, start: times.start, end: times.end, afternoonStart: times.afternoonStart || '', afternoonEnd: times.afternoonEnd || '' };
  });
}

function lunchSplit(start, end) {
  const startIndex = HOUR_CHOICES.indexOf(start);
  const endIndex = HOUR_CHOICES.indexOf(end);
  if (endIndex - startIndex < 3) return null;
  let morningEnd = '13:00';
  let afternoonStart = '16:00';
  if (!(morningEnd > start && afternoonStart > morningEnd && afternoonStart < end)) {
    morningEnd = HOUR_CHOICES[startIndex + 1];
    afternoonStart = HOUR_CHOICES[startIndex + 2];
  }
  return { end: morningEnd, afternoonStart, afternoonEnd: end };
}

function fitTimes(times) {
  const next = { ...times };
  if (next.end <= next.start) next.end = laterTime(next.start) || next.end;
  if (!next.afternoonStart) return { ...next, afternoonStart: '', afternoonEnd: '' };
  const opens = OPEN_CHOICES.filter((time) => time >= next.end);
  const afternoonStart = opens.includes(next.afternoonStart) ? next.afternoonStart : opens[0];
  const closes = HOUR_CHOICES.filter((time) => time > afternoonStart);
  const afternoonEnd = closes.includes(next.afternoonEnd) ? next.afternoonEnd : closes[closes.length - 1];
  if (!afternoonStart || !afternoonEnd || afternoonEnd <= afternoonStart) {
    return { ...next, afternoonStart: '', afternoonEnd: '' };
  }
  return { ...next, afternoonStart, afternoonEnd };
}

export function HoursField({ label = 'Working hours', value, disabled, onChange }) {
  const [open, setOpen] = useState(false);
  const [showDifferent, setShowDifferent] = useState(false);
  const [lunchNote, setLunchNote] = useState('');
  const parsed = readHours(value);
  const [editor, setEditor] = useState(() => editorFromSlots(parsed.slots));
  const preview = writeHours(slotsFromEditor(editor));
  const sharedEnds = HOUR_CHOICES.filter((time) => time > editor.start);
  const sharedEnd = sharedEnds.includes(editor.end) ? editor.end : sharedEnds[0];
  const afternoonOpens = OPEN_CHOICES.filter((time) => time >= sharedEnd);
  const afternoonCloses = HOUR_CHOICES.filter((time) => time > editor.afternoonStart);
  const customDays = WEEKDAYS.map((_, index) => index).filter((index) => editor.days[index] && editor.pinned.includes(index));
  const sameDays = WEEKDAYS.map((_, index) => index).filter((index) => editor.days[index] && !editor.pinned.includes(index));

  function openDialog() {
    const next = editorFromSlots(readHours(value).slots);
    setEditor(next);
    setShowDifferent(next.pinned.length > 0);
    setLunchNote('');
    setOpen(true);
  }

  function setShared(patch) {
    setEditor((current) => {
      const next = fitTimes({ ...current, ...patch, custom: { ...current.custom } });
      const dropped = [];
      for (const key of Object.keys(next.custom)) {
        if (sameTimes(next.custom[key], next)) {
          delete next.custom[key];
          dropped.push(Number(key));
        }
      }
      next.pinned = next.pinned.filter((index) => !dropped.includes(index));
      return next;
    });
  }

  function toggleDay(index, checked) {
    setEditor((current) => {
      const custom = { ...current.custom };
      if (!checked) delete custom[index];
      return {
        ...current,
        custom,
        pinned: checked ? current.pinned : current.pinned.filter((item) => item !== index),
        days: current.days.map((item, itemIndex) => (itemIndex === index ? checked : item)),
      };
    });
  }

  function pinDay(index) {
    setEditor((current) => (current.pinned.includes(index) ? current : { ...current, pinned: [...current.pinned, index] }));
  }

  function setCustom(index, patch) {
    setEditor((current) => {
      const base = current.custom[index] || {
        start: current.start,
        end: current.end,
        afternoonStart: current.afternoonStart,
        afternoonEnd: current.afternoonEnd,
      };
      const own = fitTimes({ ...base, ...patch });
      const custom = { ...current.custom };
      if (sameTimes(own, current)) delete custom[index];
      else custom[index] = own;
      const pinned = current.pinned.includes(index) ? current.pinned : [...current.pinned, index];
      return { ...current, custom, pinned };
    });
  }

  function addSharedLunch() {
    const split = lunchSplit(editor.start, sharedEnd);
    if (!split) {
      setLunchNote('Set a later closing time before adding a lunch break.');
      return;
    }
    setLunchNote('');
    setShared(split);
  }

  return (
    <div className="block text-sm">
      <span className="mb-1 block font-medium text-ink/80">{label}</span>
      <div className="flex gap-2">
        <input className={control} readOnly aria-label={label} placeholder="Not set" value={value || ''} disabled={disabled} />
        {!disabled && <Button type="button" variant="ghost" onClick={openDialog}>Set hours</Button>}
      </div>
      {open && (
        <Modal title="Working hours" confirmDiscard={preview !== (value || '')} onClose={() => setOpen(false)}>
          <div className="space-y-4">
            {!parsed.readable && value && <Banner tone="warn">The saved hours could not be read. Choose the days and times again.</Banner>}
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Open days</legend>
              <div className="flex flex-wrap gap-2">
                {WEEKDAYS.map((day, index) => (
                  <label key={day} className="flex items-center gap-2 rounded-md border border-line px-3 py-2 text-sm">
                    <input type="checkbox" checked={editor.days[index]} onChange={(event) => toggleDay(index, event.target.checked)} />
                    {day}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Opens">
                <select className={control} aria-label="Opens" value={editor.start} onChange={(event) => setShared({ start: event.target.value })}>
                  {OPEN_CHOICES.map((time) => <option key={time}>{time}</option>)}
                </select>
              </Field>
              <Field label={editor.afternoonStart ? 'Morning closes' : 'Closes'}>
                <select className={control} aria-label="Closes" value={sharedEnd} onChange={(event) => setShared({ end: event.target.value })}>
                  {sharedEnds.map((time) => <option key={time}>{time}</option>)}
                </select>
              </Field>
            </div>
            {editor.afternoonStart ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Afternoon opens">
                  <select className={control} aria-label="Afternoon opens" value={afternoonOpens.includes(editor.afternoonStart) ? editor.afternoonStart : afternoonOpens[0]} onChange={(event) => setShared({ afternoonStart: event.target.value })}>
                    {afternoonOpens.map((time) => <option key={time}>{time}</option>)}
                  </select>
                </Field>
                <Field label="Afternoon closes">
                  <select className={control} aria-label="Afternoon closes" value={afternoonCloses.includes(editor.afternoonEnd) ? editor.afternoonEnd : afternoonCloses[0]} onChange={(event) => setShared({ afternoonEnd: event.target.value })}>
                    {afternoonCloses.map((time) => <option key={time}>{time}</option>)}
                  </select>
                </Field>
                <Button type="button" variant="ghost" onClick={() => setShared({ end: editor.afternoonEnd || sharedEnd, afternoonStart: '', afternoonEnd: '' })}>Remove lunch break</Button>
              </div>
            ) : (
              <Button type="button" variant="ghost" onClick={addSharedLunch}>Add a lunch break</Button>
            )}
            {lunchNote && <p className="text-sm text-clay">{lunchNote}</p>}
            <p className="text-sm text-ink/70">Every ticked day uses this time. A lunch break splits the day. Set a different time only for a day that does not match.</p>
            {!showDifferent && customDays.length === 0 && sameDays.length > 0 && (
              <Button type="button" variant="ghost" onClick={() => setShowDifferent(true)}>A day is different</Button>
            )}
            {(showDifferent || customDays.length > 0) && sameDays.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">Different time</span>
                {sameDays.map((index) => (
                  <Button key={WEEKDAYS[index]} type="button" variant="ghost" onClick={() => pinDay(index)}>{WEEKDAYS[index]}</Button>
                ))}
              </div>
            )}
            {customDays.length > 0 && (
              <div className="space-y-2">
                {customDays.map((index) => {
                  const own = editor.custom[index] || { start: editor.start, end: sharedEnd, afternoonStart: editor.afternoonStart, afternoonEnd: editor.afternoonEnd };
                  const endChoices = HOUR_CHOICES.filter((time) => time > own.start);
                  const morningEnd = endChoices.includes(own.end) ? own.end : endChoices[0];
                  const dayAfternoonOpens = OPEN_CHOICES.filter((time) => time >= morningEnd);
                  const dayAfternoonCloses = HOUR_CHOICES.filter((time) => time > own.afternoonStart);
                  return (
                    <div key={WEEKDAYS[index]} className="space-y-2 rounded-md border border-line p-3">
                      <div className="grid items-center gap-2 sm:grid-cols-[4rem_1fr_1fr]">
                        <span className="text-sm font-medium">{WEEKDAYS[index]}</span>
                        <select className={control} aria-label={`${WEEKDAYS[index]} opens`} value={own.start} onChange={(event) => setCustom(index, { start: event.target.value })}>
                          {OPEN_CHOICES.map((time) => <option key={time}>{time}</option>)}
                        </select>
                        <select className={control} aria-label={`${WEEKDAYS[index]} closes`} value={morningEnd} onChange={(event) => setCustom(index, { end: event.target.value })}>
                          {endChoices.map((time) => <option key={time}>{time}</option>)}
                        </select>
                      </div>
                      {own.afternoonStart ? (
                        <div className="grid items-center gap-2 sm:grid-cols-2">
                          <select className={control} aria-label={`${WEEKDAYS[index]} afternoon opens`} value={dayAfternoonOpens.includes(own.afternoonStart) ? own.afternoonStart : dayAfternoonOpens[0]} onChange={(event) => setCustom(index, { afternoonStart: event.target.value })}>
                            {dayAfternoonOpens.map((time) => <option key={time}>{time}</option>)}
                          </select>
                          <select className={control} aria-label={`${WEEKDAYS[index]} afternoon closes`} value={dayAfternoonCloses.includes(own.afternoonEnd) ? own.afternoonEnd : dayAfternoonCloses[0]} onChange={(event) => setCustom(index, { afternoonEnd: event.target.value })}>
                            {dayAfternoonCloses.map((time) => <option key={time}>{time}</option>)}
                          </select>
                        </div>
                      ) : null}
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" variant="ghost" onClick={() => {
                          if (own.afternoonStart) setCustom(index, { end: own.afternoonEnd || own.end, afternoonStart: '', afternoonEnd: '' });
                          else {
                            const split = lunchSplit(own.start, morningEnd);
                            if (split) setCustom(index, split);
                          }
                        }}>{own.afternoonStart ? 'Remove lunch break' : 'Add a lunch break'}</Button>
                        <Button type="button" variant="ghost" onClick={() => setEditor((current) => { const custom = { ...current.custom }; delete custom[index]; return { ...current, custom, pinned: current.pinned.filter((item) => item !== index) }; })}>Use the usual time</Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            <p className="text-sm text-ink/70">{preview || 'Tick at least one day.'}</p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={!preview} onClick={() => { onChange(preview); setOpen(false); }}>Use these hours</Button>
              <Button type="button" variant="ghost" onClick={() => { onChange(''); setOpen(false); }}>Clear hours</Button>
              <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export function offlineTitle(online) {
  return online ? undefined : 'The clinic server is unreachable, so this cannot be saved yet.';
}


export function PatientPicker({ value, onChange, required = true }) {
  const [query, setQuery] = useState('');
  const [label, setLabel] = useState('');
  const [matches, setMatches] = useState([]);
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const editing = useRef(false);
  const listId = useRef(`patients-${Math.random().toString(36).slice(2, 8)}`).current;

  useEffect(() => {
    if (!value) {
      if (!editing.current) {
        setQuery('');
        setLabel('');
      }
      editing.current = false;
      return undefined;
    }
    editing.current = false;
    let cancelled = false;
    api(`/api/patients/${value}`).then((data) => {
      if (cancelled) return;
      const text = `${data.patient.fileNumber} · ${data.patient.name}`;
      setLabel(text);
      setQuery(text);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [value]);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      const term = query === label ? '' : query;
      api(`/api/patients?q=${encodeURIComponent(term)}`)
        .then((data) => { if (!cancelled) { setMatches(data.patients); setHighlight(0); } })
        .catch(() => { if (!cancelled) setMatches([]); });
    }, 180);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [open, query, label]);

  function choose(patient) {
    const text = `${patient.fileNumber} · ${patient.name}`;
    editing.current = false;
    setLabel(text);
    setQuery(text);
    onChange(String(patient.id));
    setOpen(false);
  }

  return (
    <Field label="Find patient" required={required}>
      <div className="relative">
        <input
          className={control}
          placeholder="Name, phone, file or CNIC"
          value={query}
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && matches[highlight] ? `${listId}-${matches[highlight].id}` : undefined}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onChange={(event) => {
            editing.current = true;
            setQuery(event.target.value);
            setOpen(true);
            if (value) onChange('');
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setOpen(true);
              setHighlight((index) => Math.min(index + 1, Math.max(matches.length - 1, 0)));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setHighlight((index) => Math.max(index - 1, 0));
            } else if (event.key === 'Enter' && open && matches[highlight]) {
              event.preventDefault();
              choose(matches[highlight]);
            } else if (event.key === 'Escape') {
              setOpen(false);
            }
          }}
          onBlur={() => setTimeout(() => setOpen(false), 180)}
        />
        {open && (
          <ul id={listId} role="listbox" className="absolute z-30 mt-1 max-h-56 w-full overflow-auto rounded-md border border-line bg-white shadow-card">
            {matches.length === 0 ? (
              <li className="px-3 py-2 text-sm text-ink/70">No matching patient</li>
            ) : matches.map((patient, index) => (
              <li key={patient.id} id={`${listId}-${patient.id}`} role="option" aria-selected={index === highlight}>
                <button
                  type="button"
                  className={`block w-full px-3 py-2 text-left text-sm hover:bg-paper ${index === highlight ? 'bg-paper' : ''}`}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    choose(patient);
                  }}
                >
                  <span className="font-semibold">{patient.fileNumber}</span> · {patient.name}
                  {patient.phone ? <span className="text-ink/70"> · {patient.phone}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Field>
  );
}

export function Button({ variant = 'primary', className = '', explain = false, title, disabled, ...props }) {
  const styles = {
    primary: 'bg-brand text-white hover:bg-branddark',
    ghost: 'border border-line bg-white text-ink hover:bg-paper',
    danger: 'bg-clay text-white hover:bg-red-950',
    brass: 'bg-brass text-white hover:bg-amber-800',
  };
  const button = (
    <button
      className={`rounded-md px-3 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${styles[variant]} ${className}`}
      title={title}
      disabled={disabled}
      {...props}
    />
  );
  if (explain && disabled && title) {
    return (
      <span className="flex flex-col items-start gap-1">
        {button}
        <span className="max-w-xs text-sm font-normal text-clay">{title}</span>
      </span>
    );
  }
  return button;
}

export function Field({ label, required = false, hint, error, children }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-ink/80">{label}{required ? <span className="text-clay"> *</span> : null}</span>
      {children}
      {error ? <span className="mt-1 block text-sm text-clay">{error}</span> : hint ? <span className="mt-1 block text-sm text-ink/70">{hint}</span> : null}
    </label>
  );
}

export function SecretInput({ value, onChange, autoComplete = 'new-password', required = false, maxLength = 72 }) {
  const [show, setShow] = useState(false);
  return (
    <div className="flex gap-2">
      <input className={control} type={show ? 'text' : 'password'} required={required} maxLength={maxLength} autoComplete={autoComplete} value={value} onChange={onChange} />
      <Button type="button" variant="ghost" onClick={() => setShow((current) => !current)}>{show ? 'Hide' : 'Show'}</Button>
    </div>
  );
}

export function ConfirmModal({ title, children, confirmLabel = 'Confirm', danger = false, onConfirm, onClose }) {
  return (
    <Modal title={title} onClose={onClose}>
      <div className="space-y-3">
        <div className="text-sm text-ink/80">{children}</div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant={danger ? 'danger' : 'primary'} onClick={onConfirm}>{confirmLabel}</Button>
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Modal>
  );
}

export function Banner({ tone = 'info', children }) {
  const styles = {
    info: 'border-brand/20 bg-brand/10 text-branddark',
    error: 'border-clay/20 bg-red-50 text-clay',
    warn: 'border-brass/30 bg-amber-50 text-amber-950',
  };
  return <div role={tone === 'error' ? 'alert' : 'status'} className={`rounded-md border px-3 py-2 text-sm ${styles[tone]}`}>{children}</div>;
}

export function Pill({ children, tone = 'neutral' }) {
  const styles = {
    neutral: 'bg-stone-100 text-stone-700',
    good: 'bg-emerald-100 text-emerald-800',
    warn: 'bg-amber-100 text-amber-900',
    bad: 'bg-red-100 text-red-800',
    info: 'bg-sky-100 text-sky-900',
  };
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${styles[tone]}`}>{children}</span>;
}

export function statusTone(status) {
  if (['Completed', 'paid', 'Confirmed'].includes(status)) return 'good';
  if (['Arrived', 'In Progress', 'In progress', 'partial', 'Planned'].includes(status)) return 'info';
  if (['Cancelled', 'No-show', 'void', 'pending'].includes(status)) return status === 'pending' ? 'warn' : 'bad';
  return 'neutral';
}

export function Modal({ title, children, onClose, confirmDiscard = false }) {
  const panel = useRef(null);
  const onCloseRef = useRef(onClose);
  const confirmRef = useRef(confirmDiscard);
  const discardingRef = useRef(false);
  const [discarding, setDiscarding] = useState(false);
  onCloseRef.current = onClose;
  confirmRef.current = confirmDiscard;
  discardingRef.current = discarding;
  function requestClose() {
    if (confirmRef.current) setDiscarding(true);
    else onCloseRef.current();
  }
  useEffect(() => {
    const node = panel.current;
    const previous = document.activeElement;
    const field = node?.querySelector('input, select, textarea');
    (field || node?.querySelector('button'))?.focus();
    function onKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (discardingRef.current) {
          setDiscarding(false);
          return;
        }
        if (confirmRef.current) {
          setDiscarding(true);
          return;
        }
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !node) return;
      const items = [...node.querySelectorAll('button, input, select, textarea, a[href]')].filter((item) => !item.disabled);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (previous && previous.focus) previous.focus();
    };
  }, []);
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center overflow-auto bg-ink/40 p-4" onMouseDown={requestClose}>
      <div ref={panel} role="dialog" aria-modal="true" aria-label={title} className="mt-8 w-full max-w-3xl rounded-xl bg-card p-5 shadow-card" onMouseDown={(event) => event.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 className="font-serif text-2xl text-branddark">{title}</h2>
          <button className="text-sm text-ink/70" onClick={requestClose} type="button">Close</button>
        </div>
        {discarding && (
          <div className="mb-4 space-y-2">
            <Banner tone="warn">Discard these changes?</Banner>
            <div className="flex gap-2">
              <Button type="button" variant="danger" onClick={() => onCloseRef.current()}>Discard</Button>
              <Button type="button" variant="ghost" onClick={() => setDiscarding(false)}>Keep editing</Button>
            </div>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

export function Card({ title, action, children, className = '' }) {
  return (
    <section className={`rounded-xl border border-line bg-card p-4 shadow-card ${className}`}>
      {(title || action) && (
        <div className="mb-3 flex items-center justify-between gap-3">
          {title && <h2 className="font-serif text-xl text-branddark">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

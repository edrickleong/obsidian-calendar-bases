import type {
  DurationInput,
  EventApi,
  EventClickArg,
  EventContentArg,
  EventDropArg,
  EventInput,
} from "@fullcalendar/core";
import dayGridPlugin from "@fullcalendar/daygrid";
import interactionPlugin from "@fullcalendar/interaction";
import rrulePlugin from "@fullcalendar/rrule";
import FullCalendar from "@fullcalendar/react";
import { BasesEntry, BasesPropertyId, DateValue, Value } from "obsidian";
import React, { useCallback, useEffect, useRef } from "react";

import { useApp } from "./hooks";

export interface CalendarHandle {
  updateSize(): void;
}

export interface CalendarRecurrenceOverride {
  recurrenceId: Date;
  startDate?: Date | null;
  endDate?: Date | null;
  status?: string;
  propertyOverrides: Record<string, Value>;
}

export interface CalendarEntry {
  entry: BasesEntry;
  startDate: Date;
  endDate?: Date;
  recurrenceRule?: string;
  exceptionDates: Date[];
  recurrenceOverrides: CalendarRecurrenceOverride[];
}

interface CalendarReactViewProps {
  entries: CalendarEntry[];
  weekStartDay: number;
  properties: BasesPropertyId[];
  onEntryClick: (entry: BasesEntry, isModEvent: boolean) => void;
  onEntryContextMenu: (evt: React.MouseEvent, entry: BasesEntry) => void;
  onEventDrop?: (
    entry: BasesEntry,
    newStart: Date,
    newEnd?: Date,
  ) => Promise<void>;
  editable: boolean;
  calendarHandleRef?: React.RefObject<CalendarHandle | null>;
}

export const CalendarReactView: React.FC<CalendarReactViewProps> = ({
  entries,
  weekStartDay,
  properties,
  onEntryClick,
  onEntryContextMenu,
  onEventDrop,
  editable,
  calendarHandleRef,
}) => {
  const app = useApp();
  const calendarRef = useRef<FullCalendar>(null);
  // Shared hover parent so Page Preview can manage popover lifecycle —
  // when a new popover opens, the old one on the same parent is dismissed.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const hoverParentRef = useRef<{ hoverPopover: any }>({ hoverPopover: null });

  // Expose updateSize to the parent view for resize/tab-switch handling
  useEffect(() => {
    if (calendarHandleRef) {
      (calendarHandleRef as React.RefObject<CalendarHandle | null>).current = {
        updateSize: () => calendarRef.current?.getApi().updateSize(),
      };
    }
    return () => {
      if (calendarHandleRef) {
        (calendarHandleRef as React.RefObject<CalendarHandle | null>).current =
          null;
      }
    };
  }, [calendarHandleRef]);

  const events = entries.flatMap((calEntry): EventInput[] => {
    try {
      return buildEventsForEntry(calEntry);
    } catch (error) {
      console.error(
        `Error building calendar events for ${calEntry.entry.file.path}:`,
        error,
      );
      return [buildBaseEvent(calEntry)];
    }
  });

  const handleEventClick = useCallback(
    (clickInfo: EventClickArg) => {
      const target = clickInfo.jsEvent.target as HTMLElement;
      const entry = clickInfo.event.extendedProps.entry as BasesEntry;
      const isModEvent = clickInfo.jsEvent.ctrlKey || clickInfo.jsEvent.metaKey;

      // Let interactive elements inside the event handle the click instead of opening the note
      const clickedTag = target.closest("a.tag");
      if (clickedTag) {
        return;
      }

      const clickedLink = target.closest(
        ".internal-link",
      ) as HTMLElement | null;
      if (clickedLink) {
        return;
      }

      const clickedExternal = target.closest("a.external-link") as
        | HTMLAnchorElement
        | undefined;
      if (clickedExternal?.href) {
        return;
      }

      // Default: open the event's note
      clickInfo.jsEvent.preventDefault();
      onEntryClick(entry, isModEvent);
    },
    [app, onEntryClick],
  );

  // Track contextmenu listeners per element to prevent duplicates across hover cycles
  const contextMenuListenersRef = useRef(
    new WeakMap<HTMLElement, (evt: Event) => void>(),
  );

  const handleEventMouseEnter = useCallback(
    (mouseEnterInfo: {
      event: EventApi;
      el: HTMLElement;
      jsEvent: MouseEvent;
    }) => {
      const entry = mouseEnterInfo.event.extendedProps.entry as BasesEntry;
      const el = mouseEnterInfo.el;

      if (app) {
        app.workspace.trigger("hover-link", {
          event: mouseEnterInfo.jsEvent,
          source: "bases",
          hoverParent: hoverParentRef.current,
          targetEl: el,
          linktext: entry.file.path,
        });
      }

      // Remove previous contextmenu listener if one exists (prevents duplicates)
      const prevHandler = contextMenuListenersRef.current.get(el);
      if (prevHandler) {
        el.removeEventListener("contextmenu", prevHandler);
      }

      const contextMenuHandler = (evt: Event) => {
        evt.preventDefault();
        const syntheticEvent = {
          nativeEvent: evt as MouseEvent,
          currentTarget: el,
          target: evt.target as HTMLElement,
          preventDefault: () => evt.preventDefault(),
          stopPropagation: () => evt.stopPropagation(),
        } as unknown as React.MouseEvent;
        onEntryContextMenu(syntheticEvent, entry);
      };
      contextMenuListenersRef.current.set(el, contextMenuHandler);
      el.addEventListener("contextmenu", contextMenuHandler);
    },
    [app, onEntryContextMenu],
  );

  const handleEventDrop = useCallback(
    async (dropInfo: EventDropArg) => {
      if (!onEventDrop) {
        dropInfo.revert();
        return;
      }

      const entry = dropInfo.event.extendedProps.entry as BasesEntry;
      const originalEndDate = dropInfo.event.extendedProps.originalEndDate as
        | Date
        | undefined;
      const newStart = dropInfo.event.start;
      const newEnd = dropInfo.event.end;

      if (!newStart) {
        dropInfo.revert();
        return;
      }

      // Calculate the actual end date to save
      let actualEndDate: Date | undefined = undefined;
      if (originalEndDate) {
        if (newEnd) {
          // FullCalendar gave us an adjusted end date, we need to subtract one day to get the actual end date
          actualEndDate = new Date(newEnd);
          actualEndDate.setDate(actualEndDate.getDate() - 1);
        } else {
          // Single day event - use the start date as the end date
          actualEndDate = new Date(newStart);
        }
      }

      try {
        await onEventDrop(entry, newStart, actualEndDate);
      } catch {
        dropInfo.revert();
      }
    },
    [onEventDrop],
  );

  const hasNonEmptyValue = useCallback((value: Value): boolean => {
    if (!value || !value.isTruthy()) return false;
    const str = value.toString();
    return Boolean(str && str.trim().length > 0);
  }, []);

  const PropertyValue: React.FC<{ value: Value }> = ({ value }) => {
    const elementRef = useCallback(
      (node: HTMLElement | null) => {
        if (node && app) {
          // Remove previous content (due to React strict mode causing double calls)
          while (node.firstChild) {
            node.removeChild(node.firstChild);
          }

          if (!(value instanceof DateValue)) {
            value.renderTo(node, app.renderContext);
            return;
          }

          // Special handling for DateValue to show in a more compact format
          if ("date" in value && value.date && value.date instanceof Date) {
            if ("time" in value && value.time) {
              node.appendChild(
                document.createTextNode(
                  value.date.toLocaleDateString(undefined, {
                    year: "numeric",
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  }),
                ),
              );
            } else {
              node.appendChild(
                document.createTextNode(
                  value.date.toLocaleDateString(undefined, {
                    year: "numeric",
                    month: "short",
                    day: "numeric",
                  }),
                ),
              );
            }

            return;
          }
        }
      },
      [value],
    );

    return <span ref={elementRef} />;
  };

  const renderEventContent = useCallback(
    (eventInfo: EventContentArg) => {
      if (!app) return null;

      const entry = eventInfo.event.extendedProps.entry as BasesEntry;
      const recurrenceOverride = eventInfo.event.extendedProps
        .recurrenceOverride as CalendarRecurrenceOverride | undefined;
      const validProperties: { propertyId: BasesPropertyId; value: Value }[] =
        [];
      for (const prop of properties) {
        const value =
          getOverrideValue(recurrenceOverride, prop) ??
          tryGetValue(entry, prop);
        if (value && hasNonEmptyValue(value)) {
          validProperties.push({ propertyId: prop, value });
        }
      }

      if (validProperties.length > 0) {
        const firstProperty = validProperties[0];
        const remainingProperties = validProperties.slice(1);

        return (
          <div className="bases-calendar-event-content">
            <div className="bases-calendar-event-title">
              <PropertyValue value={firstProperty.value} />
            </div>
            {remainingProperties.length > 0 && (
              <div className="bases-calendar-event-properties">
                {remainingProperties.map(({ propertyId: prop, value }) => (
                  <div key={prop} className="bases-calendar-event-property">
                    <span className="bases-calendar-event-property-value">
                      <PropertyValue value={value} />
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      } else {
        // Fallback to file basename if no properties
        return (
          <div className="bases-calendar-event-content">
            <div className="bases-calendar-event-title">
              {entry.file.basename}
            </div>
          </div>
        );
      }
    },
    [properties, app, hasNonEmptyValue],
  );

  return (
    <FullCalendar
      ref={calendarRef}
      plugins={[dayGridPlugin, interactionPlugin, rrulePlugin]}
      initialView="dayGridMonth"
      firstDay={weekStartDay}
      headerToolbar={{
        left: "",
        center: "title",
        right: "prev,today,next",
      }}
      buttonText={{
        today: "Today",
      }}
      navLinks={false}
      events={events}
      eventContent={renderEventContent}
      eventClick={handleEventClick}
      eventMouseEnter={handleEventMouseEnter}
      eventDrop={(info) => void handleEventDrop(info)}
      height="auto"
      fixedWeekCount={true}
      fixedMirrorParent={document.body ?? undefined}
      eventDurationEditable={false}
      editable={editable}
    />
  );
};

function buildEventsForEntry(calEntry: CalendarEntry): EventInput[] {
  const baseEvent = buildBaseEvent(calEntry);

  if (!calEntry.recurrenceRule) {
    return [baseEvent];
  }

  const excludedDates = [
    ...calEntry.exceptionDates,
    ...calEntry.recurrenceOverrides.map((override) => override.recurrenceId),
  ];
  const recurrenceInput = buildRecurrenceInput(
    calEntry.recurrenceRule,
    calEntry.startDate,
    excludedDates,
  );

  const recurringEvent: EventInput = {
    ...baseEvent,
    id: `${calEntry.entry.file.path}::recurring`,
    ...recurrenceInput,
    duration: getRecurringDuration(calEntry),
    editable: false,
    extendedProps: {
      ...baseEvent.extendedProps,
      isRecurring: true,
    },
  };
  delete recurringEvent.start;
  delete recurringEvent.end;

  const overrideEvents = calEntry.recurrenceOverrides
    .filter((override) => !isCancelledOverride(override))
    .map((override, index): EventInput => {
      const overrideStart = override.startDate ?? override.recurrenceId;
      const overrideEnd = override.endDate
        ? getAdjustedEndDateForDates(overrideStart, override.endDate)
        : undefined;

      return {
        ...baseEvent,
        id: `${calEntry.entry.file.path}::override::${index}`,
        start: overrideStart,
        end: overrideEnd,
        editable: false,
        extendedProps: {
          ...baseEvent.extendedProps,
          recurrenceOverride: override,
        },
      };
    });

  return [recurringEvent, ...overrideEvents];
}

function buildBaseEvent(calEntry: CalendarEntry): EventInput {
  const adjustedEndDate = getAdjustedEndDate(calEntry);
  return {
    id: calEntry.entry.file.path,
    title: calEntry.entry.file.basename,
    start: calEntry.startDate,
    end: adjustedEndDate,
    allDay: true,
    extendedProps: {
      entry: calEntry.entry,
      originalEndDate: calEntry.endDate,
    },
  };
}

function tryGetValue(entry: BasesEntry, propId: BasesPropertyId): Value | null {
  try {
    return entry.getValue(propId);
  } catch {
    return null;
  }
}

function getAdjustedEndDate(calEntry: CalendarEntry): Date | undefined {
  if (!calEntry.endDate) return undefined;
  return getAdjustedEndDateForDates(calEntry.startDate, calEntry.endDate);
}

function getAdjustedEndDateForDates(
  startDate: Date,
  endDate: Date,
): Date | undefined {
  const startDateOnly = new Date(
    startDate.getFullYear(),
    startDate.getMonth(),
    startDate.getDate(),
  );
  const endDateOnly = new Date(
    endDate.getFullYear(),
    endDate.getMonth(),
    endDate.getDate(),
  );

  if (startDateOnly.getTime() === endDateOnly.getTime()) {
    // Same day event - don't set end date to avoid showing as multi-day
    return undefined;
  }

  // Multi-day event - add one day to make end date inclusive
  const adjustedEndDate = new Date(endDate);
  adjustedEndDate.setDate(adjustedEndDate.getDate() + 1);
  return adjustedEndDate;
}

function getRecurringDuration(
  calEntry: CalendarEntry,
): DurationInput | undefined {
  const adjustedEndDate = getAdjustedEndDate(calEntry);
  if (!adjustedEndDate) return undefined;

  const durationMilliseconds =
    adjustedEndDate.getTime() - calEntry.startDate.getTime();
  if (durationMilliseconds <= 0) return undefined;

  const millisecondsPerDay = 24 * 60 * 60 * 1000;
  if (durationMilliseconds % millisecondsPerDay === 0) {
    return { days: durationMilliseconds / millisecondsPerDay };
  }

  return { milliseconds: durationMilliseconds };
}

function buildRecurrenceInput(
  recurrenceRule: string,
  startDate: Date,
  exceptionDates: Date[],
): EventInput {
  return {
    rrule: buildRRuleString(recurrenceRule, startDate, exceptionDates),
  } as EventInput;
}

function buildRRuleString(
  recurrenceRule: string,
  startDate: Date,
  exceptionDates: Date[],
): string {
  const trimmedRule = recurrenceRule.trim();
  const lines = trimmedRule
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const hasStart = lines.some((line) =>
    line.toUpperCase().startsWith("DTSTART"),
  );
  const hasRRule = lines.some((line) =>
    line.toUpperCase().startsWith("RRULE:"),
  );
  const startLine = lines.find((line) =>
    line.toUpperCase().startsWith("DTSTART"),
  );
  const formatDate = getRRuleDateFormatter(startLine);
  const normalizedLines = [
    ...(hasStart ? [] : [`DTSTART:${formatDate(startDate)}`]),
    ...(hasRRule ? lines : [`RRULE:${trimmedRule}`]),
  ];

  const formattedExceptionDates = exceptionDates.map(formatDate);
  normalizedLines.push(
    ...formattedExceptionDates.map((exceptionDate) => `EXDATE:${exceptionDate}`),
  );

  return normalizedLines.join("\n");
}

function getRRuleDateFormatter(
  startLine: string | undefined,
): (date: Date) => string {
  const normalizedStartLine = startLine?.toUpperCase() ?? "";
  if (normalizedStartLine.includes("VALUE=DATE")) {
    return formatRRuleLocalDate;
  }

  if (normalizedStartLine.endsWith("Z")) {
    return formatRRuleUtcDateTime;
  }

  return formatRRuleLocalDateTime;
}

function formatRRuleLocalDate(date: Date): string {
  const pad = (value: number) => value.toString().padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
  ].join("");
}

function formatRRuleLocalDateTime(date: Date): string {
  const pad = (value: number) => value.toString().padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    "T",
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join("");
}

function formatRRuleUtcDateTime(date: Date): string {
  const pad = (value: number) => value.toString().padStart(2, "0");
  return [
    date.getUTCFullYear(),
    pad(date.getUTCMonth() + 1),
    pad(date.getUTCDate()),
    "T",
    pad(date.getUTCHours()),
    pad(date.getUTCMinutes()),
    pad(date.getUTCSeconds()),
    "Z",
  ].join("");
}

function getOverrideValue(
  recurrenceOverride: CalendarRecurrenceOverride | undefined,
  propId: BasesPropertyId,
): Value | null {
  if (!recurrenceOverride) return null;

  return (
    recurrenceOverride.propertyOverrides[propId] ??
    (propId.startsWith("note.")
      ? recurrenceOverride.propertyOverrides[propId.slice(5)]
      : undefined) ??
    null
  );
}

function isCancelledOverride(
  recurrenceOverride: CalendarRecurrenceOverride,
): boolean {
  const status = recurrenceOverride.status?.trim().toLowerCase();
  return status === "cancelled" || status === "canceled" || status === "done";
}

import {
  BasesAllOptions,
  BasesEntry,
  BasesPropertyId,
  BasesView,
  DateValue,
  Menu,
  parsePropertyId,
  QueryController,
  Value,
} from "obsidian";
import React, { StrictMode } from "react";
import { createRoot, Root } from "react-dom/client";
import {
  CalendarEntry,
  CalendarHandle,
  CalendarReactView,
  CalendarRecurrenceOverride,
} from "./CalendarReactView";
import { AppContext } from "./context";

export const CalendarViewType = "calendar";

interface ListLikeValue extends Value {
  length(): number;
  get(index: number): Value | null;
}

interface ObjectLikeValue extends Value {
  get(key: string): Value | null;
}

export class CalendarView extends BasesView {
  type = CalendarViewType;
  scrollEl: HTMLElement;
  containerEl: HTMLElement;
  root: Root | null = null;
  calendarHandleRef = React.createRef<CalendarHandle | null>();

  // Internal rendering data
  private entries: CalendarEntry[] = [];
  private startDateProp: BasesPropertyId | null = null;
  private endDateProp: BasesPropertyId | null = null;
  private recurrenceProp: BasesPropertyId | null = null;
  private exceptionDatesProp: BasesPropertyId | null = null;
  private recurrenceOverridesProp: BasesPropertyId | null = null;
  private weekStartDay: number = 1;

  constructor(controller: QueryController, scrollEl: HTMLElement) {
    super(controller);
    this.scrollEl = scrollEl;
    this.containerEl = scrollEl.createDiv({
      cls: "bases-calendar-container is-loading",
      attr: { tabIndex: 0 },
    });
  }

  onload(): void {
    // React components will handle their own lifecycle
  }

  onunload() {
    if (this.root) {
      this.root.unmount();
      this.root = null;
    }
    this.entries = [];
  }

  onResize(): void {
    // Tell FullCalendar to recalculate dimensions (e.g. after tab switch)
    this.calendarHandleRef.current?.updateSize();
  }

  public focus(): void {
    this.containerEl.focus({ preventScroll: true });
  }

  public onDataUpdated(): void {
    this.containerEl.removeClass("is-loading");
    this.loadConfig();
    this.updateCalendar();
  }

  private loadConfig(): void {
    this.startDateProp = this.config.getAsPropertyId("startDate");
    this.endDateProp = this.config.getAsPropertyId("endDate");
    this.recurrenceProp = this.config.getAsPropertyId("recurrence");
    this.exceptionDatesProp = this.config.getAsPropertyId("exceptionDates");
    this.recurrenceOverridesProp = this.config.getAsPropertyId(
      "recurrenceOverrides",
    );
    const weekStartDayValue = this.config.get("weekStartDay") as string;

    const dayNameToNumber: Record<string, number> = {
      sunday: 0,
      monday: 1,
      tuesday: 2,
      wednesday: 3,
      thursday: 4,
      friday: 5,
      saturday: 6,
    };

    this.weekStartDay = weekStartDayValue
      ? (dayNameToNumber[weekStartDayValue] ?? 1)
      : 1; // Default to Monday
  }

  private updateCalendar(): void {
    if (!this.data || !this.startDateProp) {
      this.root?.unmount();
      this.root = null;
      this.containerEl.empty();
      this.containerEl.createDiv("bases-calendar-empty").textContent =
        "Configure a start date property to display entries";
      return;
    }

    this.entries = [];
    for (const entry of this.data.data) {
      const startDate = this.extractDate(entry, this.startDateProp);
      if (startDate) {
        const endDate = this.endDateProp
          ? (this.extractDate(entry, this.endDateProp) ?? undefined)
          : undefined;
        this.entries.push({
          entry,
          startDate,
          endDate,
          recurrenceRule: this.recurrenceProp
            ? this.extractString(entry, this.recurrenceProp)
            : undefined,
          exceptionDates: this.exceptionDatesProp
            ? this.extractDateList(entry, this.exceptionDatesProp)
            : [],
          recurrenceOverrides: this.recurrenceOverridesProp
            ? this.extractRecurrenceOverrides(
                entry,
                this.recurrenceOverridesProp,
              )
            : [],
        });
      }
    }

    this.renderReactCalendar();
  }

  private renderReactCalendar(): void {
    if (!this.root) {
      this.root = createRoot(this.containerEl);
    }

    this.root.render(
      <StrictMode>
        <AppContext.Provider value={this.app}>
          <CalendarReactView
            entries={this.entries}
            weekStartDay={this.weekStartDay}
            properties={this.config.getOrder() || []}
            onEntryClick={(entry, isModEvent) => {
              void this.app.workspace.openLinkText(
                entry.file.path,
                "",
                isModEvent,
              );
            }}
            onEntryContextMenu={(evt, entry) => {
              evt.preventDefault();
              this.showEntryContextMenu(evt.nativeEvent, entry);
            }}
            onEventDrop={(entry, newStart, newEnd) =>
              this.updateEntryDates(entry, newStart, newEnd)
            }
            editable={this.isEditable()}
            calendarHandleRef={this.calendarHandleRef}
          />
        </AppContext.Provider>
      </StrictMode>,
    );
  }

  private isEditable(): boolean {
    if (!this.startDateProp) return false;
    const startDateProperty = parsePropertyId(this.startDateProp);
    if (startDateProperty.type !== "note") return false;

    if (!this.endDateProp) return true;
    const endDateProperty = parsePropertyId(this.endDateProp);
    if (endDateProperty.type !== "note") return false;

    return true;
  }

  private extractDate(entry: BasesEntry, propId: BasesPropertyId): Date | null {
    try {
      const value = entry.getValue(propId);
      if (!value) return null;
      if (!(value instanceof DateValue)) return null;
      // Private API
      if ("date" in value && value.date && value.date instanceof Date) {
        return value.date;
      }

      return null;
    } catch (error) {
      console.error(`Error extracting date for ${entry.file.name}:`, error);
      return null;
    }
  }

  private extractString(
    entry: BasesEntry,
    propId: BasesPropertyId,
  ): string | undefined {
    try {
      const value = entry.getValue(propId);
      if (!value || !value.isTruthy()) return undefined;

      const text = value.toString().trim();
      return text.length > 0 ? text : undefined;
    } catch (error) {
      console.error(`Error extracting string for ${entry.file.name}:`, error);
      return undefined;
    }
  }

  private extractDateList(entry: BasesEntry, propId: BasesPropertyId): Date[] {
    try {
      const value = entry.getValue(propId);
      return this.extractDatesFromValue(value);
    } catch (error) {
      console.error(`Error extracting dates for ${entry.file.name}:`, error);
      return [];
    }
  }

  private extractDatesFromValue(value: Value | null): Date[] {
    if (!value || !value.isTruthy()) return [];

    if (isListLikeValue(value)) {
      const dates: Date[] = [];
      for (let index = 0; index < value.length(); index++) {
        const date = this.extractDateFromValue(value.get(index));
        if (date) {
          dates.push(date);
        }
      }

      return dates;
    }

    const date = this.extractDateFromValue(value);
    return date ? [date] : [];
  }

  private extractDateFromValue(value: Value | null): Date | null {
    if (!value || !value.isTruthy()) return null;

    if (value instanceof DateValue) {
      // Private API
      if ("date" in value && value.date && value.date instanceof Date) {
        return value.date;
      }
    }

    const parsed = new Date(value.toString());
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private extractRecurrenceOverrides(
    entry: BasesEntry,
    propId: BasesPropertyId,
  ): CalendarRecurrenceOverride[] {
    try {
      const value = entry.getValue(propId);
      if (!value || !value.isTruthy()) return [];

      const overrideValues: Value[] = [];
      if (isListLikeValue(value)) {
        for (let index = 0; index < value.length(); index++) {
          const overrideValue = value.get(index);
          if (overrideValue) {
            overrideValues.push(overrideValue);
          }
        }
      } else {
        overrideValues.push(value);
      }

      return overrideValues
        .map((overrideValue) => this.extractRecurrenceOverride(overrideValue))
        .filter(
          (override): override is CalendarRecurrenceOverride =>
            override !== null,
        );
    } catch (error) {
      console.error(
        `Error extracting recurrence overrides for ${entry.file.name}:`,
        error,
      );
      return [];
    }
  }

  private extractRecurrenceOverride(
    value: Value,
  ): CalendarRecurrenceOverride | null {
    if (!isObjectLikeValue(value)) return null;

    const recurrenceId =
      this.extractDateFromValue(getObjectValue(value, "recurrenceId")) ??
      this.extractDateFromValue(getObjectValue(value, "recurrence-id"));
    if (!recurrenceId) return null;

    const propertyOverrides: Record<string, Value> = {};
    for (const key of this.getOverridePropertyKeys()) {
      const overrideValue = getObjectValue(value, key);
      if (overrideValue && overrideValue.isTruthy()) {
        propertyOverrides[key] = overrideValue;
      }
    }

    const startValue =
      this.getFirstObjectValue(
        value,
        this.getOverrideDateKeys(this.startDateProp),
      ) ??
      getObjectValue(value, "start") ??
      getObjectValue(value, "dtstart");
    const endValue =
      this.getFirstObjectValue(
        value,
        this.getOverrideDateKeys(this.endDateProp),
      ) ??
      getObjectValue(value, "end") ??
      getObjectValue(value, "dtend");

    const statusValue = getObjectValue(value, "status");

    return {
      recurrenceId,
      startDate: this.extractDateFromValue(startValue),
      endDate: this.extractDateFromValue(endValue),
      status: statusValue?.isTruthy() ? statusValue.toString() : undefined,
      propertyOverrides,
    };
  }

  private getOverridePropertyKeys(): string[] {
    const keys = new Set<string>([
      "recurrenceId",
      "recurrence-id",
      "start",
      "end",
      "dtstart",
      "dtend",
      "status",
    ]);

    for (const prop of this.config.getOrder() || []) {
      for (const key of this.getPropertyLookupKeys(prop)) {
        keys.add(key);
      }
    }

    for (const prop of [this.startDateProp, this.endDateProp]) {
      for (const key of this.getPropertyLookupKeys(prop)) {
        keys.add(key);
      }
    }

    return Array.from(keys);
  }

  private getOverrideDateKeys(propId: BasesPropertyId | null): string[] {
    return propId ? this.getPropertyLookupKeys(propId) : [];
  }

  private getPropertyLookupKeys(propId: BasesPropertyId | null): string[] {
    if (!propId) return [];

    const keys: string[] = [propId];
    if (propId.startsWith("note.")) {
      keys.push(propId.slice(5));
    }

    return keys;
  }

  private getFirstObjectValue(
    objectValue: ObjectLikeValue,
    keys: string[],
  ): Value | null {
    for (const key of keys) {
      const value = getObjectValue(objectValue, key);
      if (value && value.isTruthy()) {
        return value;
      }
    }

    return null;
  }

  private showEntryContextMenu(evt: MouseEvent, entry: BasesEntry): void {
    const file = entry.file;
    const menu = Menu.forEvent(evt);

    this.app.workspace.handleLinkContextMenu(menu, file.path, "");

    menu.addItem((item) =>
      item
        .setSection("danger")
        .setTitle("Delete file")
        .setIcon("lucide-trash-2")
        .setWarning(true)
        .onClick(() => this.app.fileManager.promptForDeletion(file)),
    );
  }

  private async updateEntryDates(
    entry: BasesEntry,
    newStart: Date,
    newEnd?: Date,
  ): Promise<void> {
    if (!this.startDateProp) return;

    const file = entry.file;
    const startPropName = this.startDateProp;
    const endPropName = this.endDateProp;

    const extractedStartProp = startPropName.startsWith("note.")
      ? startPropName.slice(5)
      : null;

    const extractedEndProp = endPropName?.startsWith("note.")
      ? endPropName.slice(5)
      : null;

    const shouldUpdate =
      extractedStartProp !== null &&
      (!this.endDateProp || extractedEndProp !== null);

    if (!shouldUpdate) {
      return;
    }

    await this.app.fileManager.processFrontMatter(file, (frontmatter) => {
      const formatDate = (date: Date): string => {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, "0");
        const day = String(date.getDate()).padStart(2, "0");
        return `${year}-${month}-${day}`;
      };

      frontmatter[extractedStartProp] = formatDate(newStart);
      if (this.endDateProp && newEnd && extractedEndProp) {
        frontmatter[extractedEndProp] = formatDate(newEnd);
      }
    });
  }

  public setEphemeralState(state: unknown): void {
    // State management could be extended for React component
  }

  public getEphemeralState(): unknown {
    return {};
  }

  static getViewOptions(): BasesAllOptions[] {
    return [
      {
        displayName: "Date properties",
        type: "group",
        items: [
          {
            displayName: "Start date",
            type: "property",
            key: "startDate",
            placeholder: "Property",
          },
          {
            displayName: "End date (optional)",
            type: "property",
            key: "endDate",
            placeholder: "Property",
          },
          {
            displayName: "Recurrence rule (optional)",
            type: "property",
            key: "recurrence",
            placeholder: "Property",
          },
          {
            displayName: "Exception dates (optional)",
            type: "property",
            key: "exceptionDates",
            placeholder: "Property",
          },
          {
            displayName: "Recurrence overrides (optional)",
            type: "property",
            key: "recurrenceOverrides",
            placeholder: "Property",
          },
        ],
      },
      {
        displayName: "Calendar options",
        type: "group",
        items: [
          {
            displayName: "Week starts on",
            type: "dropdown",
            key: "weekStartDay",
            default: "monday",
            options: {
              sunday: "Sunday",
              monday: "Monday",
              tuesday: "Tuesday",
              wednesday: "Wednesday",
              thursday: "Thursday",
              friday: "Friday",
              saturday: "Saturday",
            },
          },
        ],
      },
    ];
  }
}

function isListLikeValue(value: Value): value is ListLikeValue {
  const maybeList = value as Partial<ListLikeValue>;
  return (
    typeof maybeList.length === "function" && typeof maybeList.get === "function"
  );
}

function isObjectLikeValue(value: Value): value is ObjectLikeValue {
  const maybeObject = value as Partial<ObjectLikeValue>;
  return typeof maybeObject.get === "function" && !isListLikeValue(value);
}

function getObjectValue(
  objectValue: ObjectLikeValue,
  key: string,
): Value | null {
  try {
    return objectValue.get(key);
  } catch {
    return null;
  }
}

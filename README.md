## Calendar Bases

<a href='https://ko-fi.com/W7W71T4JPP' target='_blank'><img height='36' style='border:0px;height:36px;' src='https://storage.ko-fi.com/cdn/kofi5.png?v=6' border='0' alt='Buy Me a Coffee at ko-fi.com' /></a>

![](./screenshot.png)

Adds a calendar layout to [Obsidian Bases](https://help.obsidian.md/bases) so you can display notes with dates in an interactive calendar view.

Built with [FullCalendar](https://github.com/fullcalendar/fullcalendar) for a robust and feature-rich calendar experience.

- Dynamically display entries that match your filters on their respective dates.
- Drag and drop events to reschedule them - automatically updates note frontmatter.
- Navigate between months with intuitive controls.
- Support for single-day and multi-day events (with optional end dates).
- Support for recurring events, exception dates, and per-occurrence overrides.
- Click entries to open them or use context menus for more options.

## Installation

This plugin requires Obsidian v1.10.0 or later to work.

### Install via Community Plugins

Calendar Bases is available under Community Plugins. It can be found [here](obsidian://show-plugin?id=calendar-bases).

### Install via BRAT

1. Install the [BRAT plugin](obsidian://show-plugin?id=obsidian42-brat) under Community Plugins.
2. Open BRAT settings and click "Add beta plugin".
3. Enter the URL of this repository: `https://github.com/edrickleong/obsidian-calendar-bases`.
4. Under "Select a version", choose the Latest version.
5. Click "Add plugin".


## Documentation

### Date Properties

To display entries on the calendar, configure a start date property in the view configuration menu. The property must contain a valid date string.

```yaml
# Date property examples
startDate: 2025-10-15
startDate: 2025-10-15T10:00:00

# Optional end date for multi-day events
endDate: 2025-10-18
```

Any JavaScript-parseable date format is supported. For multi-day events, configure both a start date and an optional end date property.

### Recurring Events

Calendar views can optionally map properties for recurrence rules, exception dates, and recurrence overrides. These fields are configured per Base view, so you can choose the property names that match your notes.

```yaml
views:
  - type: calendar
    name: Calendar
    startDate: note.start
    endDate: note.end
    recurrence: note.recurrence
    exceptionDates: note.exdate
    recurrenceOverrides: note.recurrenceOverrides
```

The recurrence property accepts an RRULE string, with or without the `RRULE:` prefix.

```yaml
---
start: 2026-06-02
end: 2026-06-02
recurrence: FREQ=WEEKLY;BYDAY=TU
exdate:
  - 2026-06-16
recurrenceOverrides:
  - recurrenceId: 2026-06-09
    start: 2026-06-10
    end: 2026-06-10
---
```

Exception dates remove individual generated occurrences. Recurrence overrides remove the original generated occurrence at `recurrenceId` and render a one-off replacement using any override fields in the object. Override fields use the same property names configured in the Base view, for example `start`/`end` when the view uses `note.start`/`note.end`.

## Credits

This plugin uses [FullCalendar](https://github.com/fullcalendar/fullcalendar).

## License

This project is licensed under the MIT License.

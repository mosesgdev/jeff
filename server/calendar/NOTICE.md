# Third-party notice: OpenMausBot (Apache-2.0)

The calendar (server/calendar/, web/src/lib/cal/, web/src/ui/views/Kalender*.tsx and the calendar part of
web/src/ui/views/kalender.css) is ported from Life OS, whose calendar adapts code from OpenMausBot,
https://github.com/milind-soni/OpenMausBot (commit ac08cf72), licensed under the Apache License, Version 2.0
(full text: `LICENSES/OpenMausBot-Apache-2.0.txt`).

OpenMausBot
Copyright 2026 Milind Soni and OpenMausBot contributors

Adapted parts: collision packing and card fit (src/lib/routine-calendar.ts, CalendarEventCard.tsx), the day/week
grid with drag-to-create, move and resize, the mini month and the event panel (RoutineCalendarPage.tsx,
routines/CalendarSidebar.tsx). Changes: Europe/Berlin wall time, 15-minute snap, Google Calendar through Composio
with etag checks and readback, Hermes cron jobs as routines, German copy, Jeff's design tokens.

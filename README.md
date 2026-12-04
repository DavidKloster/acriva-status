# status.acriva.de: Acriva's status page

The public status page for Acriva's app, sign-in and mail intake. It is a static page on GitHub Pages, served from outside Acriva's own servers, so it still answers when the app is down. The Acriva team enters incidents in `status.json`; the page reads that file and reloads it every minute. There are no subscriptions and no on-call promise.

- `index.html` (German) and `en/index.html` (English): the page.
- `assets/status-model.js`: reads `status.json` and derives each service's state, the 90 days of history and the availability. `assets/status.js` renders it, `assets/status-text.js` holds its words in both languages, `assets/status.css` the look.
- `status.json`: the incidents. It is the only file edited by hand in the published repository.
- `CNAME`: the custom domain for GitHub Pages.

The page's source lives in Acriva's main repository under `status/`. The published repository gets it from `just status-page-build <checkout>`, which never overwrites its `status.json`.

## Declaring an incident

Add an entry to `incidents` in `status.json` and commit it (the GitHub web editor works from a phone). GitHub Pages publishes the change within a minute or two.

```json
{
  "incidents": [
    {
      "id": "2026-12-02-mail-delay",
      "title": { "de": "Verzögerung beim E-Mail-Eingang", "en": "Mail intake delayed" },
      "components": ["mail"],
      "impact": "degraded",
      "start": "2026-12-02T08:45:00+01:00",
      "end": null,
      "updates": [
        {
          "at": "2026-12-02T08:50:00+01:00",
          "step": "investigating",
          "de": "E-Mails an Ihre Acriva-Adresse kommen verspätet an. Wir prüfen das.",
          "en": "Emails to your Acriva address are arriving late. We are looking into it."
        }
      ]
    }
  ]
}
```

- **`id`:** lower-case letters, digits and dashes, unique; the date and a word are enough.
- **`components`:** one or more of `app`, `login`, `mail`.
- **`impact`:** `maintenance`, `degraded` or `outage`. A service shows the worst impact of its running incidents. Only `outage` lowers the availability.
- **`start`, `end` and each update's `at`:** a time with its offset (`+01:00` in winter, `+02:00` in summer, or `Z`). An incident runs from `start` until `end`; `end` stays `null` while its end isn't known. An incident whose `start` lies ahead shows as announced; a maintenance window can carry its planned `end` from the start. Times must exist on the calendar: the check refuses 30 February and 24:00.
- **`updates`:** each with a `step` (`investigating`, `identified`, `monitoring`, `resolved`) and the text in `de` and `en`. Add a new update at every change; the page shows the newest first.
- **Ending it:** add an update with `"step": "resolved"` and set `end`; a `resolved` update without an `end` is refused. The incident stays on the page for 14 days and in the history bars for 90.

Keep every entry: the history and the availability are computed from them. Write what a customer notices and what they can do, never a customer's name, a workspace or internal details.

A file the page can't read shows "Der Stand lässt sich gerade nicht laden" instead of the state. To check a file before you commit it, run `node scripts/status-page.mjs check <file>` in the main repository.

## Preview

```sh
just status-page-build /tmp/status-preview
python3 -m http.server -d /tmp/status-preview 8081
# then open http://localhost:8081/ and http://localhost:8081/en/
```

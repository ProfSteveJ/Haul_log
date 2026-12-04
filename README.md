# Haul log – demonstrator

A simple app that fishers can use on a phone or tablet to record what came up in each haul, how the animals looked, the weather and sea, and anything that seemed unusual.

**This is a demonstrator.** Records are kept only on the phone they were made on. Nothing is sent to any server. Fishers can export their records as a .zip file (spreadsheet plus photos and voice notes) and share it by email or messaging.

## What's in this folder

| File | What it is | Do I need to edit it? |
|---|---|---|
| `questions.txt` | **All the questions, options and the app name** | **Yes – this is the one to edit** |
| `README.md` | This guide | Only if you want to |
| `index.html` | The page that loads the app | No |
| `app.js` | The app itself | No |
| `styles.css` | Colours, sizes and layout | Only to change the look |
| `sw.js` | Lets the app work offline at sea | No |
| `manifest.webmanifest` | Lets phones install it like an app | No |
| `icons/` | The app's icon | Only to change the icon |

## Changing the questions

Everything is in `questions.txt`. The notes at the top of that file explain each kind of line. In short:

```
SECTION: Lobsters

QUESTION: How many lobsters did you land?
ID: lobsters_landed
NUMBER: Lobsters landed
COMPARE: amount
```

- To **change wording**, edit the text after `QUESTION:` or the options after `CHOOSE ONE:` and similar lines.
- To **add a question**, copy a whole block (from `QUESTION:` down to the line before the next `QUESTION:`), paste it where you want it, and give it a new `ID:`.
- To **reorder**, move whole blocks up or down.
- To **stop asking a question** without deleting it, add `HIDE: yes` under it.

### On GitHub (changes everyone's app)

1. Open `questions.txt` in the repository on github.com.
2. Click the **pencil** icon (Edit this file).
3. Make your changes.
4. Click **Commit changes…**, write a short note of what you changed, and click **Commit changes**.
5. The live app updates within a minute or two. Phones pick up the new questions next time they open the app with a signal.

GitHub keeps every earlier version, so a mistake can always be undone (open the file and click **History**).

### On a phone (for trying ideas in a co-design session)

1. In the app, tap **Questions**.
2. Edit the text, tap **Check**, then **Use on this phone**.
3. This only changes that one phone. When you're happy, tap **Copy** or **Download** and paste the text into `questions.txt` on GitHub.
4. To undo, tap **Questions**, then **Go back to the website questions**.

## Putting it online with GitHub Pages

1. Sign in to [github.com](https://github.com) (or create a free account or organisation).
2. Click **+** (top right), then **New repository**. Name it, for example `haul-log`. Choose **Public**. Click **Create repository**.
3. On the new repository page, click **uploading an existing file**. Drag in **everything in this folder** (including the `icons` folder). Click **Commit changes**.
4. Go to **Settings**, then **Pages** (left menu). Under **Branch**, choose **main** and **/ (root)**, then click **Save**.
5. After a minute or two the page shows your link, like `https://yourname.github.io/haul-log/`.

Open that link on a phone to use the app. To install it:

- **iPhone or iPad:** open the link in Safari, tap **Share**, then **Add to Home Screen**.
- **Android:** open the link in Chrome, tap **⋮**, then **Add to Home screen** or **Install app**.

## What the export contains

| File | Shape | Use |
|---|---|---|
| `records.csv` | One row per haul, fixed columns built from `questions.txt` | Statistics, Bayesian networks, joining to sensor data |
| `notes.csv` | One row per typed note, voice note or photo, with its context | Qualitative (open / axial) coding |
| `data_dictionary.csv` | One row per column | What each column means and how it's coded |
| `records.json` | Everything, as stored on the phone | Backup, or software that reads JSON |
| `questions.txt` | The questions in use at export | Record of what was asked |
| `media/` | Photos and voice notes | File names start with date and `record_id` |

**Coding in `records.csv`:**

- Every question has a `<id>__status` column: `answered`, `skipped` or `not_asked`. When a question wasn't answered, its other columns are `NA`.
- Each tick-box option has its own column: `1` = ticked, `0` = not ticked. Tick-and-count options also have a `_count` column.
- "Compared with usual" is given as the words (`__vs_usual`) and as a number (`__vs_usual_score`): −1 / 0 / +1 for lower / normal / higher, or 0 / 1 / 2 for normal / a bit unusual / very unusual. "Not sure" is `NA`.
- **Joining to sensor data:** use `pot_id` and the soak period from `haul_window_start_utc` to `haul_window_end_utc` (all times UTC, ISO 8601).
- Columns stay the same between exports unless `questions.txt` changes. `questions_version` shows which version of the questions each record used. If a question is changed, answers given to the old version are kept in `records.json`.

**For coding notes:** voice notes are exported as audio. Fill in the `transcript` column of `notes.csv` (by hand or with transcription software) before coding. Coding results can be linked back to `records.csv` through `record_id`.

**String and pot names:** set these up on each phone (tap the boat name on the home screen). Use exactly the same names as on the sensor pots, so the records match the sensor data.

## Updating the app files

- **Changing only `questions.txt`:** just replace the file. Phones pick it up next time they open the app with a signal.
- **Changing `app.js`, `styles.css` or `index.html`:** also open `sw.js` and change `CACHE = 'haullog-v3'` to the next number (`v4`, and so on), and change `APP_VERSION` at the top of `app.js`. This makes phones replace their saved offline copy. The version number is shown at the bottom of the home screen, so you can check which version a phone is running.

## Privacy and security

- The app is plain files with no server-side code. It loads nothing from other websites, and a Content Security Policy in `index.html` stops it from doing so.
- Records, photos and voice notes are stored only on the phone, unencrypted by the app. Phones encrypt their storage when locked, so fishers should use a screen lock.
- Hidden metadata (EXIF, which can include GPS position and phone details) is removed from every photo when it is added.
- Exports are ordinary .zip files. Sharing them by email or messaging apps is not end-to-end encrypted; cover this in the project's data management plan.
- Typed text that starts with `=`, `+`, `-` or `@` is exported with a `'` in front, so spreadsheet programs can't run it as a formula.
- **iPhone and iPad:** if the app is only opened in Safari, the phone may delete its records after 7 days without use. Adding it to the Home Screen prevents this; the app shows a reminder until it has been added.

## Things to know

- **Location:** the app asks for the phone's location when a record is started. If the fisher says no, the record is still saved without it.
- **Photos** are shrunk to a sensible size to save space on the phone.
- **Voice notes** are saved as audio (up to 3 minutes each). They are not turned into text.
- **Clearing browser data** on the phone will delete records that haven't been exported.
- The app needs to be opened once with a signal; after that it works offline.
- It doesn't use cookies, analytics or any outside services.

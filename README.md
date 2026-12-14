# Fastest Finger

Live-class quiz: students solve a question, photograph their handwritten work, and the fastest correct answers make the Top 10.

- **Students:** `https://snehal-raj.github.io/fastest-finger/?b=<batch code>`
- **Teacher:** `https://snehal-raj.github.io/fastest-finger/?admin=1` (sign in with Google, rajsnehal1200@gmail.com)

## How it runs (all free)

| Part | Service |
| :--- | :--- |
| Website | GitHub Pages, rebuilt automatically on every push to `main` |
| Database + sign-in | Firebase project `fastest-finger-snehal` (Spark plan, no card) |

The Firebase web settings in `.env.production` are public by design. Security comes from `firestore.rules`,
which is published in the Firebase console (Firestore → Rules).

## Anti-cheating

- **Live camera only** (per question): no gallery uploads or forwarded photos.
- Name, question and time are stamped on every photo.
- Copied photos are flagged ("Same photo as …").
- Leaving the page before submitting is shown to the teacher.
- Submit times come from the server clock. Late, repeat or early-peek attempts are blocked by the rules.

## Housekeeping

Every 3 days, tap **Delete old answers** on the dashboard (yellow banner, or section 08).
It removes student answers and photos older than 3 days from all batches and keeps questions and Top 10s.
This keeps the project inside the free 1 GB.

## Changing the teacher email

Edit `teacherEmails()` at the top of `firestore.rules`, paste it into Firebase console → Firestore → Rules, and press **Publish**.

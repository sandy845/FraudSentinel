# FraudSentinel

**Detect. Protect. Prevent.**

An Intelligent Digital Payment Fraud Detection and Security Platform.

## Current Phase

This repository currently contains the **public landing page** (frontend-only phase). The Customer Portal, Business Portal, Administrator & Investigation Portal, and Supabase backend integration are planned for subsequent phases.

## Project Structure

```text
FraudSentinel/
├── frontend/
│   ├── index.html
│   ├── css/
│   │   ├── style.css
│   │   └── responsive.css
│   ├── js/
│   │   └── script.js
│   └── assets/
│       ├── images/
│       ├── icons/
│       └── logo/
│           └── fraudsentinel-logo.svg
├── supabase/
├── documentation/
├── tests/
├── .gitignore
└── README.md
```

## Technologies Used

- HTML5
- CSS3
- Vanilla JavaScript
- Bootstrap 5
- Bootstrap Icons
- Google Fonts (Inter)

## Running Locally

Serve the `frontend/` directory with any static file server, for example:

```powershell
python -m http.server 8080 --directory frontend
```

Then open `http://localhost:8080` in your browser.

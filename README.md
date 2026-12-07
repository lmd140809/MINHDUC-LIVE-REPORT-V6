# MINHDUC LIVE REPORT PRO V6.0.1

AI-assisted evidence review for user-selected public text and screenshots.

## Scope and safeguards
- Manual submission only; no automatic reporting, mass reporting, account targeting, or automated clicking.
- AI output is preliminary and requires human review.
- Do not infer speaker identity from text or identify people by face.
- A rare game skin/effect is not proof of cheating.
- Obtain and retain only content you are authorized to review.

## Files
- `server/`: Express API, OpenAI Responses API integration, SQLite evidence database.
- `tampermonkey/`: user-operated browser panel.
- `render.yaml`: Render deployment blueprint.

## Deploy to Render
1. Push this repository to a private GitHub repository.
2. In Render, create a Web Service from the repository, or use the Blueprint.
3. Set `OPENAI_API_KEY` to your API key.
4. Set `OPENAI_MODEL` to a model ID enabled for your API account that supports image input.
5. Set `APP_TOKEN` to a long random secret (at least 32 characters).
6. Ensure a persistent disk is mounted at `/var/data`.
7. Deploy and visit `/health`.

## Local run
```bash
cd server
cp .env.example .env
npm install
npm start
```

## Tampermonkey setup
Edit `API_BASE` and `APP_TOKEN` in `tampermonkey/MINHDUC-V6.user.js`.
Important: a token embedded in a userscript is visible to users who can inspect it.
Do not distribute this prototype publicly. For multi-user/public use, implement
per-user authentication and server-side session tokens first.

## API endpoints
- `GET /health`
- `POST /api/analyze/text`
- `POST /api/analyze/image`
- `GET /api/evidence`
- `GET /api/evidence/:id/image`

All `/api/*` endpoints require `Authorization: Bearer <APP_TOKEN>`.

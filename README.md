# TTRPGLLM

A local-first tabletop RPG simulator. An LLM can interpret player actions and narrate the next beat, while the server validates rules and world changes and stores the campaign in SQLite. The player stays in control of consequential decisions and enters their own physical dice.

## Try the demo

With Node.js 22 and npm installed:

```sh
npm ci
npm run demo
```

Open [localhost:4175](http://127.0.0.1:4175), choose **Play**, and type **I listen at the service door.** Enter four regular dice (`8, 7, 4, 2`) and one Hunger die (`5`), then open **Chronicle** and load the session to inspect the saved action and consequence. [Full walkthrough](./demo/README.md).

**The Last Signal** is a simple scripted scene. It uses the real dice resolver, validator, campaign database, and journal with no model credentials. Its database is temporary; rerunning the demo starts a fresh scene.

## How it works

1. The React client sends an action to the Storyteller API.
2. The Director returns a structured proposal: narration, a roll request, or suggested world changes.
3. The server validates the proposal against campaign state and the selected rules package. When a physical roll is needed, the turn pauses for the player.
4. SQLite saves the result, accepted changes, and transcript so the session can resume after a reload.

The simulator includes a campaign library, character sheets and resources, facts with visibility and provenance, pressure clocks, a GM review workflow, and backups and timeline recovery. Vampire: The Masquerade Fifth Edition is the primary implemented rules package; it is not a complete rulebook implementation. The bundled generic d20 package is experimental. This is an unofficial, independent project.

## Run with a model

Copy `.env.example` to `.env` and set either `GEMINI_API_KEY` or `OPENAI_API_KEY`. Run `npm run dev`, open the local Vite address, and select the configured provider in **Settings**. This starts with a minimal campaign; use the Director tools to add lore and scene state, or import a compatible campaign. Provider requests can incur usage charges.

The [VTM quickstart](./docs/vtm-quickstart.md) walks through setting up a V5 campaign, importing an original sample sheet, and taking your first turn.

Keep this app local: the API is bound to loopback and does not implement hosted accounts or authentication. Keep `.env`, databases, restore points, and exports out of Git.

## Verify

```sh
npm test
npm run lint
npm run build
npx playwright install chromium
npm run test:demo
```

## License

The original TTRPGLLM code, documentation, and demo content are released under the [MIT License](./LICENSE). This license does not grant rights to third-party material or trademarks. Vampire: The Masquerade and World of Darkness are third-party properties; this project is unofficial and does not distribute their rulebooks or artwork.

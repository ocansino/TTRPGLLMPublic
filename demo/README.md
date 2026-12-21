# The Last Signal

A one-turn portfolio demo of TTRPGLLM: at an abandoned station, a night courier hears her name over the intercom.

1. From the project root, install dependencies with `npm ci`, then run `npm run demo`.
2. Visit [the local demo](http://127.0.0.1:4175) and open **Play**.
3. Send **I listen at the service door.** The scripted Storyteller asks for a roll using Iris's Wits and Awareness.
4. Roll four regular d10s and one Hunger d10, or enter **8, 7, 4, 2** and **5** for a straightforward success. For a normal failure, use **4, 3, 2, 2** and **4** instead.
5. Read the result, then open **Chronicle** and load the session to inspect the saved action, roll, and consequences. Reload the page to see the same saved state.

This is a scripted showcase, not a free-play model session. The actual rules, validation, and persistence still run on the server. No API key is used, and the demo uses its own temporary SQLite database. Stop and rerun it for a fresh scene.

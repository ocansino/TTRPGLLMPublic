# Play a Vampire: The Masquerade 5e scene

Want to see one turn without an API key? Start with [The Last Signal](../demo/README.md). This guide is for running your own scene with a live Storyteller model.

1. **Set up the Storyteller.** Run `npm ci`. Copy `.env.example` to `.env` and set one provider key: `GEMINI_API_KEY` or `OPENAI_API_KEY`. Run `npm run dev`, open the local Vite address, then select the configured provider and model in **Settings** and save the runtime settings. Live calls may incur provider charges.
2. **Create a fresh game.** In **Settings → Campaign controls**, choose **Vampire: The Masquerade 5th Edition** under **New campaign system**, then click **New Campaign**.
3. **Give the player character a sheet.** Open **Characters → Import JSON** and select [the sample player sheet](../examples/vtm-player-sheet.json). The minimal starter creates a character named `Player Character`. The import matches by name, so keep that name when adapting the sample for the starter; a different name creates an NPC. The sample is a small import fixture, not a full character-creation template.
4. **Start playing.** Open **Play** and try: *“I’m a night courier arriving at a shuttered station after midnight. I hear my name over the intercom and listen for movement behind the service door.”* If the app asks for a roll, submit the regular and Hunger dice separately as shown in the roll panel. After the turn resolves, open **Chronicle → Load session** to see what was recorded.

The simulator implements supported mechanics in code, including dice pools, Hunger dice, Rouse checks, and damage and recovery. It does not implement every power or rule. Use the [official V5 core rulebook](https://renegadegamestudios.com/vampire-the-masquerade-5th-edition-roleplaying-game-core-rulebook/) for character creation and rulings the app doesn’t cover. The rulebook is not required as an upload, and this project does not distribute it.

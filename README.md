# See the Systems: Sky Lab

An interactive 3D lab that explains why the sky is blue and why sunsets and hazy skies change color. Students can lower the sun, change the haze, and explore what sources reported about real skies, including wildfire smoke, dust storms, and volcanic ash.

**[Open the live demo](https://seethesystems.com/light-lab/demos/08-sky.html?demo=1)**

![Sky Lab showing the orange sky over New York City during the June 7, 2023 wildfire smoke event](docs/screenshot.png)

Enter a place and date, such as "New York, June 7 2023", or choose an event on the timeline. The lab adjusts the sun and haze to match the evidence and shows citations and confidence. Details that no source reported remain blank, and the lab explains when a reconstruction is approximate.

## How it uses Exa

| Product | Use |
| --- | --- |
| **Exa Deep Search** | Looks up a place and date and returns structured details about the sky, with citations and confidence for each reported detail. Implemented in [the server](server/sky-exa-server.mjs). |
| **Exa Agent** | Collected the documented sky events saved in [demos/sky-exa.json](demos/sky-exa.json). These form the timeline. This is stored research data; the included server does not start new Agent runs. |
| **Exa Decisions** | Checks whether retrieved sources support a student's claim and returns a verdict and confidence while the lab illustrates the topic. Implemented in [the server](server/sky-exa-server.mjs). |
| **Exa Monitors** | **Planned.** Future monitors would add newly reported smoke, dust, and eruption events. Monitors are not implemented in this repository. |

Live place lookups also use the [Open-Meteo geocoding API](https://open-meteo.com/en/docs/geocoding-api) to find coordinates.

## Run locally

Requires Node.js 20 or newer. There are no npm dependencies to install. The 3D view loads Three.js from jsDelivr.

To use the saved results and guided demo without an API key:

```bash
git clone https://github.com/virgilrenfroe/see-the-systems-open.git
cd see-the-systems-open
npm start
```

Open [http://localhost:8080](http://localhost:8080). Add `?demo=1` to start the guided demo.

To enable live searches and claim checks, start the server with your own [Exa API key](https://dashboard.exa.ai/api-keys):

```bash
read -rsp "Exa API key: " EXA_API_KEY && echo
export EXA_API_KEY
npm start
```

On Windows PowerShell:

```powershell
$env:EXA_API_KEY = Read-Host "Exa API key"
npm start
```

The server reads the key from the `EXA_API_KEY` environment variable. It does not automatically read `.env` files. Keep the key on the server and never commit it or put it in the browser files.

The supplied `demos/sky-exa-config.json` contains `{"apiBase":""}`, so the page calls the server it was loaded from. This copy does not use the hosted See the Systems search server.

Live lookups that match saved results open those saved results. To try a live search, enter a different place and a full date, for example "Canberra, January 4 2020".

### Configuration

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `EXA_API_KEY` | unset | Enables live Exa requests. Without it, saved results remain available. |
| `PORT` | `8080` | HTTP port. |
| `SKY_EXA_STATE_DIR` | `.sky-exa-state/` | Stores cached results and usage limits. Use persistent storage when deploying. |
| `TRUST_PROXY` | `0` | Number of trusted reverse proxies that append to `X-Forwarded-For`. Leave unset for direct connections. |
| `ALLOWED_ORIGINS` | unset | Comma-separated additional origins allowed to call the API from another site. |

The server caches repeated requests and stops live requests when its estimated spending reaches $1 per UTC day. Each visitor can make up to 8 live requests per hour and 20 per day. These are estimates, so also set a spending limit on your Exa account if available. When live search is unavailable or a limit is reached, the page falls back to saved results.

The static server refuses requests for hidden files and directories. By default, rate limiting uses the direct connection's address and ignores `X-Forwarded-For`. If you deploy behind a reverse proxy, set `TRUST_PROXY` to the exact number of proxies, and make sure clients cannot connect to the server directly while bypassing those proxies.

### Static hosting

You can also serve this directory as a static site to offer the saved results only:

```bash
python3 -m http.server 8000
```

To connect a separately hosted frontend to your own server, set `apiBase` in `demos/sky-exa-config.json` to that server's origin and set `ALLOWED_ORIGINS` on the server to the frontend's origin.

## Files

- `demos/08-sky.html`: the 3D sky lesson.
- `demos/sky-exa.js`, `demos/sky-exa.css`, `demos/sky-exa.json`: the Exa explorer, styles, and saved results.
- `server/sky-exa-server.mjs`: the Node.js server for the page and Exa requests.
- `tests/`: automated tests.

Run the tests with:

```bash
npm test
```

The tests simulate Exa responses and do not need an API key or make paid requests.

## License

© 2026 Virgil Renfroe

The original code in this repository is released under the GNU Affero General Public License, version 3 or (at your option) any later version (**AGPL-3.0-or-later**). See [LICENSE](LICENSE) for the full text.

You can use, study, modify, and share this code, including for commercial purposes. If you distribute a copy or a modified version, or let other people interact with a modified version over a network, you must provide the corresponding source code under the same license. If you run a modified version as a website, offer its users a way to get that source.

Third-party material listed in [THIRD_PARTY.md](THIRD_PARTY.md) keeps its own licenses.

- The Instrument Sans font is licensed under the [SIL Open Font License 1.1](assets/fonts/OFL-InstrumentSans.txt).
- The Exa logo and the Exa name are trademarks of Exa. They are **not covered by the AGPL** and are used only to identify the integration. Remove the logo or obtain permission from Exa before using it in another context.
- Quoted source excerpts, headlines, and linked articles remain the property of their respective publishers and are not covered by this project's AGPL license.

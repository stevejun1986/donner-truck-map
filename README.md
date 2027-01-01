# Donner truck map

Can a truck get over Donner right now? **See the page: https://stevejun1986.github.io/donner-truck-map/**

One page for a normal five-axle tractor and trailer on I-80, with a separate answer westbound and eastbound: **No chains, Chains required, Max chains, Trucks held, Closed** or **Unknown**. Under each answer is Caltrans' own wording and its time.

**Not official.** Posted signs and officers win. Check [Caltrans QuickMap](https://quickmap.dot.ca.gov/), call Caltrans at 800-427-7623, or see [Nevada 511](https://www.nvroads.com/).

It shows what Caltrans publishes for I-80 within 65 miles of the summit, westbound first: status, chain control points, roadside message signs, lane and ramp closures, and cameras. Weather alerts are added from the National Weather Service. It covers California to the state line, plus Caltrans' signs just inside Nevada. It does not know about Nevada road closures.

Caltrans' road weather stations are left out: when checked on December 31, 2026, that feed had not updated since May.

## Chain control colors

The boxes at the top, one for each direction:

- **Green:** no chains.
- **Yellow:** chains required, up to max chains.
- **Red:** I-80 is closed or trucks are held, at the state line or anywhere else in range.
- **Grey:** unknown, because the chain control signs are missing, old or can't be read. Don't read it as clear.

## How it decides

- The boxes follow Caltrans' chain control signs, the same signs the map pins show. Each box shows the most restrictive sign in its direction.
- The I-80 road report doesn't change the box. If it says trucks can't go, disagrees, or is missing, old or unclear, the box carries a short flag and the report's wording is shown below.
- **Old or missing signs are unknown, never clear.**
- A closure to single drive axle tractors pulling doubles is not a closure for this truck. Report wording it can't sort is shown and flagged.
- Caltrans writes "from A to B" in the direction of travel, so "from Applegate to the Nevada State Line" counts as eastbound. A full closure with no direction given counts both ways.
- Chains required with no truck level given shows as Chains required, with a note that Caltrans doesn't say max.
- Message signs and lane closures are shown but don't change the answer.
- A sign turning all truck and trailer combinations around shows as Trucks held, because cars may still be moving.

## Maximum ages

Except for the camera list, each is judged by the feed's own timestamp, not by when it was fetched.

| Feed | Oldest allowed | How it gets here |
|---|---|---|
| Chain control signs | 15 minutes | Browser, direct |
| I-80 road report | 30 minutes | Cloudflare Worker, because Caltrans doesn't allow browser access. Scheduled job as a spare |
| Message signs | 15 minutes | Browser, direct |
| Lane and ramp closures | 30 minutes | Cloudflare Worker, because the full list is about 700 KB uncompressed. Scheduled job as a spare |
| Weather alerts | 15 minutes | Browser, direct |
| Camera stills | 15 minutes, then greyed and marked old | Browser, direct, when tapped |
| Camera list (names, places, in service or not) | 24 hours, by when it was saved | Scheduled job, or the browser directly if that copy is missing or old |

The limits are in `js/status.js`. The page rechecks ages every 30 seconds and fetches again every 4 minutes. A feed that hasn't changed isn't downloaded again.

An open page also checks every 5 minutes for a new version of itself and reloads when there is one, unless someone touched it in the last minute.

## Run it

Needs Node 22 or later, on Windows, Mac or Linux. There is nothing else to install.

```bash
npm test
```

```bash
npm run serve
```

Then open http://localhost:8080. It refreshes the road report, closures and camera list every 10 minutes for as long as it runs.

## Publishing

A GitHub Actions job saves the road report, closures and camera list and publishes the page, on every push to `main` and on a 10-minute timer. GitHub can run the timer late. The Worker covers the gaps. If the road report still gets too old, the boxes say "Road report unknown" and keep following the signs.

Publishing is on while the repository variable `PAGES_ENABLED` is `true` and Pages is set to deploy from GitHub Actions. To stop it, change the variable to `false`. The last published page stays up, and its road report ages out.

## The Cloudflare Worker

GitHub's timer can skip hours: overnight into January 1, 2027 it ran twice. So the page asks a small Cloudflare Worker for the road report and closures, and uses the scheduled job's saved copy only if that one is newer. Ages are judged the same way for both.

The Worker is `worker/worker.js`. It passes on those two Caltrans files and nothing else, keeps each for a minute or two, and has request logging turned off. To deploy it, from the `worker` folder:

```bash
npx wrangler@4 deploy
```

Then put the address it prints in `js/config.js` and in `connect-src` in `index.html`. While `js/config.js` is empty, the page uses only the saved copies.

## Credits and license

Road data and cameras from [Caltrans](https://cwwp2.dot.ca.gov/), alerts from the [National Weather Service](https://www.weather.gov/), map © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), drawn with [Leaflet](https://leafletjs.com/) (BSD 2-Clause, in `vendor/leaflet`).

Licensed under the GNU General Public License, version 3 or later. See [LICENSE](LICENSE). To suggest a change, open an issue; see [CONTRIBUTING.md](CONTRIBUTING.md).

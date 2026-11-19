import { defineConfig } from 'vite';
import cesium from 'vite-plugin-cesium';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const source = resolve('Aji4_cesium_starter_6Nov');
const manifestPromise = readFile(join(source, 'scenarios.json'), 'utf8').then(JSON.parse);

function apiManifest(manifest) {
  return {
    ...manifest,
    api: { mesh: '/api/aji4/mesh_cells.geojson' },
    scenarios: manifest.scenarios.map(scenario => ({
      ...scenario,
      api: {
        hydrograph: `/api/aji4/hydrographs/${scenario.id}.json`,
        inflowProjection: `/api/aji4/inflow-projections/${scenario.id}.json`,
        depth: `/api/aji4/depth/${scenario.id}.bin`
      }
    }))
  };
}

async function hydrograph(scenario) {
  const csv = await readFile(join(source, scenario.hydrograph_csv), 'utf8');
  const rows = csv.trim().split(/\r?\n/).slice(1).map(line => {
    const [hour, reservoir_inflow_m3s, dam_release_m3s, flooded_area_km2] = line.split(',').map(Number);
    return { hour, reservoir_inflow_m3s, dam_release_m3s, flooded_area_km2 };
  });
  return { scenarioId: scenario.id, rows };
}

async function inflowProjection(scenario) {
  const { rows } = await hydrograph(scenario);
  const peak = rows.reduce((highest, row) => row.reservoir_inflow_m3s > highest.reservoir_inflow_m3s ? row : highest, rows[0]);
  return {
    scenarioId: scenario.id,
    peakHour: peak.hour,
    peakM3s: peak.reservoir_inflow_m3s,
    points: rows.map(({ hour, reservoir_inflow_m3s }) => ({ hour, inflowM3s: reservoir_inflow_m3s }))
  };
}

// Static mock API: the same URLs work under Vite and in the built site.
function aji4InundationAssets() {
  return {
    name: 'aji4-inundation-assets',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const path = new URL(req.url, 'http://localhost').pathname;
        if (!path.startsWith('/api/aji4/')) return next();
        try {
          const manifest = await manifestPromise;
          if (path === '/api/aji4/scenarios.json') {
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(apiManifest(manifest)));
            return;
          }
          if (path === '/api/aji4/legend.png') {
            res.setHeader('Content-Type', 'image/png');
            res.end(await readFile(join(source, 'legend.png')));
            return;
          }
          if (path === '/api/aji4/mesh_cells.geojson') {
            res.setHeader('Content-Type', 'application/geo+json');
            res.end(await readFile(join(source, 'mesh_cells.geojson')));
            return;
          }
          const hydro = path.match(/^\/api\/aji4\/hydrographs\/([A-Z][0-9]{3}_[123]gates?)\.json$/);
          const projection = path.match(/^\/api\/aji4\/inflow-projections\/([A-Z][0-9]{3}_[123]gates?)\.json$/);
          const depth = path.match(/^\/api\/aji4\/depth\/([A-Z][0-9]{3}_[123]gates?)\.bin$/);
          const id = hydro?.[1] || projection?.[1] || depth?.[1];
          const scenario = manifest.scenarios.find(item => item.id === id);
          if (!scenario) {
            res.statusCode = 404; res.end('Not found'); return;
          }
          if (hydro) {
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(await hydrograph(scenario)));
          } else if (projection) {
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(await inflowProjection(scenario)));
          } else if (depth) {
            res.setHeader('Content-Type', 'application/octet-stream');
            res.end(await readFile(join(source, scenario.depth_bin)));
          } else {
            res.statusCode = 404; res.end('Not found');
          }
        } catch (error) {
          next(error);
        }
      });
    },
    async writeBundle(output) {
      const destination = resolve(output.dir || 'dist', 'api/aji4');
      const manifest = await manifestPromise;
      await mkdir(destination, { recursive: true });
      await writeFile(join(destination, 'scenarios.json'), JSON.stringify(apiManifest(manifest)));
      await cp(join(source, 'legend.png'), join(destination, 'legend.png'));
      await cp(join(source, 'mesh_cells.geojson'), join(destination, 'mesh_cells.geojson'));
      const hydroDestination = join(destination, 'hydrographs');
      await mkdir(hydroDestination, { recursive: true });
      const projectionDestination = join(destination, 'inflow-projections');
      await mkdir(projectionDestination, { recursive: true });
      const depthDestination = join(destination, 'depth');
      await mkdir(depthDestination, { recursive: true });
      for (const scenario of manifest.scenarios) {
        await cp(join(source, scenario.depth_bin), join(depthDestination, `${scenario.id}.bin`));
        await writeFile(join(hydroDestination, `${scenario.id}.json`), JSON.stringify(await hydrograph(scenario)));
        await writeFile(join(projectionDestination, `${scenario.id}.json`), JSON.stringify(await inflowProjection(scenario)));
      }
    }
  };
}

export default defineConfig({
  server: { proxy: { '/api/v1': 'http://127.0.0.1:8000' } },
  preview: { proxy: { '/api/v1': 'http://127.0.0.1:8000' } },
  plugins: [cesium(), aji4InundationAssets()]
});

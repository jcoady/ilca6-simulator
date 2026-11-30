export interface BathymetryFeatureProperties {
  name: string;
  depthBand: 'very-shallow' | 'shallow' | 'shoal';
  depthLabel: string;
}

export interface BathymetryPolygonFeature {
  type: 'Feature';
  properties: BathymetryFeatureProperties;
  geometry: {
    type: 'Polygon';
    coordinates: [number, number][][];
  };
}

export interface BathymetryFeatureCollection {
  type: 'FeatureCollection';
  features: BathymetryPolygonFeature[];
}

function makeCirclePolygon(
  centerLat: number,
  centerLon: number,
  radiusLatDeg: number,
  radiusLonDeg: number,
  segments = 32
): [number, number][] {
  const ring: [number, number][] = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    ring.push([
      centerLon + Math.cos(a) * radiusLonDeg,
      centerLat + Math.sin(a) * radiusLatDeg,
    ]);
  }
  return ring;
}

/**
 * Curated coastal bathymetry & shallow-water habitat polygons for key sailing venues
 * (San Pedro / LA28, Fortaleza, Palma de Mallorca). Coordinates are [lon, lat] GeoJSON.
 */
export const VENUE_BATHYMETRY_GEOJSON: BathymetryFeatureCollection = {
  type: 'FeatureCollection',
  features: [
    // --- San Pedro / LA28 ---
    {
      type: 'Feature',
      properties: {
        name: 'Cabrillo Shallow Water Habitat',
        depthBand: 'very-shallow',
        depthLabel: '1–4m',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-118.2885, 33.7118],
            [-118.2795, 33.7138],
            [-118.2745, 33.7115],
            [-118.2768, 33.7068],
            [-118.2855, 33.7058],
            [-118.2895, 33.7085],
            [-118.2885, 33.7118],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: {
        name: 'Outer Harbor Shallow Water Habitat (Pier 400)',
        depthBand: 'shallow',
        depthLabel: '3–6m',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-118.2675, 33.7235],
            [-118.2575, 33.7245],
            [-118.2535, 33.7195],
            [-118.2595, 33.7155],
            [-118.2685, 33.7185],
            [-118.2675, 33.7235],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: {
        name: 'Point Fermin Rocky Shelf',
        depthBand: 'very-shallow',
        depthLabel: '1–5m',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-118.3065, 33.7068],
            [-118.2945, 33.7055],
            [-118.2895, 33.7032],
            [-118.2925, 33.6992],
            [-118.3035, 33.7005],
            [-118.3115, 33.7042],
            [-118.3065, 33.7068],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: {
        name: 'San Pedro Shelf Contour (10m)',
        depthBand: 'shoal',
        depthLabel: '5–10m',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-118.315, 33.708],
            [-118.292, 33.704],
            [-118.273, 33.705],
            [-118.255, 33.704],
            [-118.256, 33.694],
            [-118.282, 33.693],
            [-118.312, 33.697],
            [-118.315, 33.708],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: {
        name: 'Long Beach / Belmont Shallow Shelf',
        depthBand: 'shallow',
        depthLabel: '2–7m',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-118.185, 33.758],
            [-118.145, 33.749],
            [-118.122, 33.738],
            [-118.128, 33.726],
            [-118.162, 33.736],
            [-118.188, 33.746],
            [-118.185, 33.758],
          ],
        ],
      },
    },

    // --- Fortaleza, Brazil (Iracema & Great Reef) ---
    {
      type: 'Feature',
      properties: {
        name: 'Iracema Nearshore Reefs',
        depthBand: 'very-shallow',
        depthLabel: '1–4m',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-38.524, -3.718],
            [-38.504, -3.719],
            [-38.491, -3.721],
            [-38.492, -3.712],
            [-38.51, -3.711],
            [-38.525, -3.713],
            [-38.524, -3.718],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: {
        name: 'Mucuripe Point Shoals',
        depthBand: 'shallow',
        depthLabel: '2–6m',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [makeCirclePolygon(-3.707, -38.474, 0.008, 0.011)],
      },
    },
    {
      type: 'Feature',
      properties: {
        name: 'Great Reef Outer Shoal',
        depthBand: 'shoal',
        depthLabel: '4–9m',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [makeCirclePolygon(-3.688, -38.495, 0.011, 0.014)],
      },
    },

    // --- Palma de Mallorca ---
    {
      type: 'Feature',
      properties: {
        name: 'Palma Bay Shallow Shelf',
        depthBand: 'shallow',
        depthLabel: '2–7m',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [2.642, 39.561],
            [2.675, 39.552],
            [2.715, 39.532],
            [2.732, 39.506],
            [2.716, 39.498],
            [2.688, 39.524],
            [2.652, 39.546],
            [2.634, 39.556],
            [2.642, 39.561],
          ],
        ],
      },
    },
    {
      type: 'Feature',
      properties: {
        name: 'Cala Major / Illetas Rocky Shelf',
        depthBand: 'very-shallow',
        depthLabel: '1–5m',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [2.588, 39.544],
            [2.612, 39.552],
            [2.626, 39.549],
            [2.618, 39.541],
            [2.594, 39.535],
            [2.588, 39.544],
          ],
        ],
      },
    },
  ],
};

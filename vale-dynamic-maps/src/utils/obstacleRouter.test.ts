import { ObstacleRect, polylineHitsAnyObstacle, routeEdgeAvoidingObstacles } from './obstacleRouter';

describe('obstacleRouter', () => {
  // Simula CORE-01 (y=80) -> A07-SW01 (y=580) com fileira DIST-04, DIST-05, DIST-06 no caminho (y=320)
  const distObstacles: ObstacleRect[] = [
    { id: 'DIST-04', x: 1450, y: 320, width: 220, height: 80 },
    { id: 'DIST-05', x: 1850, y: 320, width: 220, height: 80 },
    { id: 'DIST-06', x: 2250, y: 320, width: 220, height: 80 },
  ];

  it('routes Orthogonal cross-layer edge (CORE -> A07-SW01) through free vertical channel without crossing DIST cards', () => {
    const geom = routeEdgeAvoidingObstacles({
      lineStyle: 'smoothstep',
      sourceX: 1560, // logo acima do DIST-04!
      sourceY: 160,
      targetX: 2360, // logo abaixo do DIST-06!
      targetY: 580,
      isHorizontalHandles: false,
      obstacles: distObstacles,
    });

    expect(polylineHitsAnyObstacle(geom.points, distObstacles)).toBe(false);
  });

  it('routes Straight edge around intermediate blocking card instead of passing behind it', () => {
    const blockingCard: ObstacleRect[] = [{ id: 'MID-SW', x: 450, y: 280, width: 220, height: 80 }];
    const geom = routeEdgeAvoidingObstacles({
      lineStyle: 'straight',
      sourceX: 560,
      sourceY: 150,
      targetX: 560,
      targetY: 520,
      isHorizontalHandles: false,
      obstacles: blockingCard,
    });

    expect(geom.points.length).toBeGreaterThanOrEqual(3);
    expect(polylineHitsAnyObstacle(geom.points, blockingCard)).toBe(false);
  });

  it('routes Curved edge around intermediate blocking card', () => {
    const blockingCard: ObstacleRect[] = [{ id: 'MID-SW', x: 450, y: 280, width: 220, height: 80 }];
    const geom = routeEdgeAvoidingObstacles({
      lineStyle: 'bezier',
      sourceX: 560,
      sourceY: 150,
      targetX: 560,
      targetY: 520,
      isHorizontalHandles: false,
      obstacles: blockingCard,
    });

    expect(geom.points.length).toBeGreaterThanOrEqual(3);
    expect(polylineHitsAnyObstacle(geom.points, blockingCard)).toBe(false);
  });
});

import { canvasViewportKey, readCanvasViewport, rememberCanvasViewport } from '../canvasViewport';

const steps = [{ id: 'survey', kind: 'research' }, { id: 'review', kind: 'research', depends_on: ['survey'] }];
const key = canvasViewportKey('svc', 'pilot', 'req-a', 'conv-a', 3, steps);
const viewport = { x: 123.5, y: -42, zoom: 1.25 };

it('preserves native viewport across remount with exact scientific and conversation identity', () => {
  rememberCanvasViewport(key, viewport);
  expect(readCanvasViewport(key)).toEqual(viewport);
  expect(readCanvasViewport(key)).not.toBe(viewport);
  expect(readCanvasViewport(canvasViewportKey('svc2', 'pilot', 'req-a', 'conv-a', 3, steps))).toBeUndefined();
  expect(readCanvasViewport(canvasViewportKey('svc', 'other', 'req-a', 'conv-a', 3, steps))).toBeUndefined();
  expect(readCanvasViewport(canvasViewportKey('svc', 'pilot', 'req-b', 'conv-a', 3, steps))).toBeUndefined();
  expect(readCanvasViewport(canvasViewportKey('svc', 'pilot', 'req-a', 'conv-b', 3, steps))).toBeUndefined();
  expect(readCanvasViewport(canvasViewportKey('svc', 'pilot', 'req-a', 'conv-a', 4, steps))).toBeUndefined();
  expect(readCanvasViewport(canvasViewportKey('svc', 'pilot', 'req-a', 'conv-a', undefined, steps))).toBeUndefined();
  expect(readCanvasViewport(canvasViewportKey('svc', 'pilot', 'req-a', 'conv-a', 3, steps.slice(0, 1)))).toBeUndefined();
  expect(readCanvasViewport(canvasViewportKey('svc', 'pilot', 'req-a', 'conv-a', 3,
    [steps[0], { ...steps[1], depends_on: [] }]))).toBeUndefined();
});

it('never saves an unbound or invalid viewport and bounds retained preferences', () => {
  expect(canvasViewportKey('svc', 'pilot', null, null, undefined, steps)).toBeNull();
  rememberCanvasViewport(null, viewport);
  expect(readCanvasViewport(null)).toBeUndefined();
  rememberCanvasViewport('invalid', { ...viewport, zoom: 0 });
  rememberCanvasViewport('invalid', { ...viewport, x: Infinity });
  expect(readCanvasViewport('invalid')).toBeUndefined();
  for (let i = 0; i < 33; i++) rememberCanvasViewport('bounded-' + i, viewport);
  expect(readCanvasViewport('bounded-0')).toBeUndefined();
  expect(readCanvasViewport('bounded-32')).toEqual(viewport);
});

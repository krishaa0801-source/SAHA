// Unit tests for the admin's per-product fit data validation. Run: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseSizeFit, parseFitProfile, crossCheck, fitProfileStatus } = require('../../server/services/fitMatch/garmentInput');

test('size fit: valid ranges and length are kept as numbers (strings accepted)', () => {
  const { fit, errors } = parseSizeFit({ bustMin: '32', bustMax: 36, waistMin: 26, waistMax: 30, hipMin: 36, hipMax: 40, length: '40.5' }, 'M');
  assert.deepEqual(errors, []);
  assert.deepEqual(fit, { bustMin: 32, bustMax: 36, waistMin: 26, waistMax: 30, hipMin: 36, hipMax: 40, length: 40.5 });
});

test('size fit: blanks stay null — nothing is invented', () => {
  const { fit, errors } = parseSizeFit({ bustMin: '', bustMax: null }, 'M');
  assert.deepEqual(errors, []);
  assert.deepEqual(fit, { bustMin: null, bustMax: null, waistMin: null, waistMax: null, hipMin: null, hipMax: null, length: null });
});

test('size fit: min greater than max is rejected', () => {
  assert.match(parseSizeFit({ bustMin: 37, bustMax: 36 }, 'M').errors[0], /minimum can't be greater/);
});

test('size fit: half a range, non-numbers and out-of-bounds values are rejected', () => {
  assert.equal(parseSizeFit({ waistMin: 26 }, 'M').errors.length, 1);
  assert.equal(parseSizeFit({ hipMin: 'abc', hipMax: 40 }, 'M').errors.length, 1);
  assert.equal(parseSizeFit({ bustMin: 320, bustMax: 360 }, 'M').errors.length, 1);
  assert.equal(parseSizeFit({ length: 0 }, 'M').errors.length, 1);
});

test('fit profile: valid enums kept, invalid rejected, blank → null', () => {
  assert.deepEqual(parseFitProfile({ stretchLevel: 'HIGH', fitType: 'BODYCON', lengthType: '' }), {
    fitProfile: { stretchLevel: 'HIGH', fitType: 'BODYCON', lengthType: null },
    errors: [],
  });
  assert.equal(parseFitProfile({ stretchLevel: 'EXTREME' }).errors.length, 1);
});

test('stretch level and fit type become required once any range is entered', () => {
  const sizes = [{ size: 'M', fit: { bustMin: 32, bustMax: 36 } }];
  assert.equal(crossCheck({ stretchLevel: null, fitType: null }, sizes).length, 2);
  assert.equal(crossCheck({ stretchLevel: null, fitType: null }, [{ size: 'M', fit: null }]).length, 0);
});

test('fit status flags exactly what is missing, per offered size', () => {
  const status = fitProfileStatus({
    fitProfile: { stretchLevel: 'LOW', fitType: null, lengthType: 'MIDI' },
    sizes: [
      { size: 'S', quantity: 1, fit: { bustMin: 32, bustMax: 34, waistMin: 26, waistMax: 28, hipMin: 36, hipMax: 38, length: 40 } },
      { size: 'M', quantity: 2 },
      { size: 'L', quantity: 0 }, // not offered → not required
    ],
  });
  assert.equal(status.bodyComplete, false);
  assert.equal(status.lengthComplete, false);
  assert.deepEqual(status.missing, ['fit type', 'body ranges for M', 'shoulder-to-hem length for M']);
});

test('fit status: legacy product with no fit data at all is incomplete, not an error', () => {
  const status = fitProfileStatus({ sizes: [{ size: 'M', quantity: 1 }] });
  assert.equal(status.bodyComplete, false);
});

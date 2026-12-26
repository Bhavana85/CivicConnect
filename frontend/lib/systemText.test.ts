import { test } from 'node:test';
import assert from 'node:assert/strict';
import { systemRemark, imageErrorText } from './systemText.ts';

const t = (key: string, options?: Record<string, unknown>) => (options ? `${key}(${Object.values(options).join(',')})` : key);

test('default remarks are translated and typed text is kept as written', () => {
  assert.equal(systemRemark(t, 'Complaint submitted by citizen'), 'remarks.submitted');
  assert.equal(systemRemark(t, 'Crew sent on Monday: 2 people'), 'Crew sent on Monday: 2 people');
  assert.equal(systemRemark(t, 'Priority changed from LOW to HIGH: near a school'),
    'remarks.priority_changed(government.ui.priority_names.low,government.ui.priority_names.high): near a school');
  assert.equal(systemRemark(t, 'Department changed from Not set to Water Supply', (d) => `dept:${d}`),
    'remarks.department_changed(remarks.not_set,dept:Water Supply)');
  assert.equal(systemRemark(t, 'Resolution: ಗುಂಡಿ ಮುಚ್ಚಲಾಗಿದೆ | Remark: Issue resolved on site with photo proof.'),
    'remarks.resolution: ಗುಂಡಿ ಮುಚ್ಚಲಾಗಿದೆ | remarks.remark: remarks.resolved_photo');
});

test('only the known photo messages are translated', () => {
  assert.equal(imageErrorText(t, 'Photo must be 5 MB or smaller.'), 'imageErrors.too_large');
  assert.equal(imageErrorText(t, 'Something else'), 'Something else');
});

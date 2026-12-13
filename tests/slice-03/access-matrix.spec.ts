import { test } from '@playwright/test';
import { accessMatrix } from '../support/access-matrix.ts';

test.use({ timezoneId: 'UTC' });
test('the same policy gates HTML, raw text, pins, owner previews and screenshots', accessMatrix);

import { test } from '@playwright/test';
import { accessMatrix } from '../support/access-matrix.ts';

test.use({ timezoneId: 'UTC' });
test('standalone readers enforce current access and confidentiality on GET and HEAD', accessMatrix);

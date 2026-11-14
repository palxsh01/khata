import { beforeEach } from 'vitest';
import { wipeAll } from '../db/database';

beforeEach(wipeAll);

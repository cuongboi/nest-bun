import { FormatRegistry } from '@sinclair/typebox';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?(z|[+-]([01]\d|2[0-3]):?[0-5]\d)?$/i;
const IPV4 = /^((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

const FORMATS: Record<string, (value: string) => boolean> = {
  email: (v) => EMAIL.test(v),
  uuid: (v) => UUID.test(v),
  date: (v) => DATE.test(v) && !Number.isNaN(Date.parse(v)),
  time: (v) => TIME.test(v),
  'date-time': (v) => {
    const i = v.search(/[tT ]/);
    return i > 0 && DATE.test(v.slice(0, i)) && TIME.test(v.slice(i + 1)) && !Number.isNaN(Date.parse(v));
  },
  uri: (v) => {
    try {
      return !!new URL(v).protocol;
    } catch {
      return false;
    }
  },
  url: (v) => FORMATS.uri(v),
  ipv4: (v) => IPV4.test(v),
  ipv6: (v) => v.includes(':') && /^[0-9a-f:.]+$/i.test(v),
  regex: (v) => {
    try {
      new RegExp(v);
      return true;
    } catch {
      return false;
    }
  },
};

/**
 * TypeBox validates `format` only for formats registered in `FormatRegistry`.
 * Unknown formats fail validation, so register the common ones once at startup.
 * Existing registrations are kept unless `override` is true.
 */
export function registerTypeBoxFormats(override = false): void {
  for (const [name, check] of Object.entries(FORMATS)) {
    if (override || !FormatRegistry.Has(name)) FormatRegistry.Set(name, check);
  }
}

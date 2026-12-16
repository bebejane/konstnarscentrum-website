/**
 * Swedish personal identity number (personnummer) in the form `YYMMDD-XXXX`.
 * Shared between the public application form, the member account form and the
 * DatoCMS field validator so all three accept exactly the same format.
 */
export const SSN_PATTERN = /^\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])-\d{4}$/;

/** The same pattern as a string, for DatoCMS `format.custom_pattern`. */
export const SSN_PATTERN_SOURCE = '^\\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\\d|3[01])-\\d{4}$';

export const SSN_FORMAT_ERROR = 'Personnummer måste vara i formatet ÅÅMMDD-XXXX';

export const SSN_TOOLTIP_TEXT =
	'Om du vill få e-postfakturor direkt till din bank, behöver du fylla i ditt personnummer nedan. Du behöver också aktivera tjänsten e-faktura hos din bank och söka på "Konstnärscentrum Öst".';

/**
 * Normalise a stored SSN to `YYMMDD-XXXX`. Accepts 10-digit or 12-digit forms
 * with or without a separator (`YYMMDDXXXX`, `YYMMDD-XXXX`, `YYYYMMDDXXXX`,
 * `YYYYMMDD-XXXX`, `YYMMDD+XXXX`). Returns null if the value cannot be
 * normalised or is not a valid-looking date/number.
 */
export const normalizeSsn = (value: string): string | null => {
	const digits = value.trim().replace(/\D/g, '');
	const ten =
		digits.length === 12 ? digits.slice(2) : digits.length === 10 ? digits : null;
	if (!ten) return null;
	const candidate = `${ten.slice(0, 6)}-${ten.slice(6)}`;
	return SSN_PATTERN.test(candidate) ? candidate : null;
};

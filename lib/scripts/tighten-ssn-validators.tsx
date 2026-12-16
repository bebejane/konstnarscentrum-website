import * as dotenv from 'dotenv';
dotenv.config({ path: './.env' });

import { buildClient } from '@datocms/cma-client-node';
import { SSN_PATTERN, SSN_PATTERN_SOURCE, normalizeSsn } from '../ssn';

const environment = process.env.DATOCMS_ENVIRONMENT ?? 'main';
const client = buildClient({ apiToken: process.env.GRAPHQL_API_TOKEN_FULL as string, environment });

const MODELS = ['member', 'application'];
const FIELD_API_KEY = 'ssn';
const DESCRIPTION = 'Ogiltigt personnummer – använd formatet ÅÅMMDD-XXXX';

type PendingUpdate = {
	recordId: string;
	normalized: string;
};

type ModelPlan = {
	model: string;
	fieldId: string;
	existingValidators: Record<string, any>;
	total: number;
	filled: number;
	valid: number;
	updates: PendingUpdate[];
	unparseable: { recordId: string; shape: string }[];
};

const shapeOf = (value: string) => value.replace(/\d/g, '#').replace(/[A-Za-zÅÄÖåäö]/g, 'A');

const planModel = async (model: string): Promise<ModelPlan> => {
	let itemType: any;
	try {
		itemType = await client.itemTypes.find(model);
	} catch {
		itemType = null;
	}
	if (!itemType) throw new Error(`Could not find model "${model}" in environment "${environment}"`);

	const field = (await client.fields.list(itemType.id)).find(
		(f: any) => f.api_key === FIELD_API_KEY
	);
	if (!field) throw new Error(`Could not find "${model}.${FIELD_API_KEY}" in environment "${environment}"`);

	const plan: ModelPlan = {
		model,
		fieldId: field.id,
		existingValidators: (field.validators ?? {}) as Record<string, any>,
		total: 0,
		filled: 0,
		valid: 0,
		updates: [],
		unparseable: [],
	};

	for await (const record of client.items.listPagedIterator({ filter: { type: model } })) {
		plan.total++;
		const raw = (record as any)[FIELD_API_KEY];
		if (raw === undefined || raw === null || raw === '') continue;
		plan.filled++;

		const value = String(raw);
		if (SSN_PATTERN.test(value)) {
			plan.valid++;
			continue;
		}

		const normalized = normalizeSsn(value);
		if (!normalized) {
			plan.unparseable.push({ recordId: record.id, shape: shapeOf(value) });
			continue;
		}

		plan.updates.push({ recordId: record.id, normalized });
	}

	return plan;
};

async function run() {
	const apply = process.argv.includes('--apply');
	const plans = await Promise.all(MODELS.map(planModel));
	const unparseable = plans.flatMap((p) => p.unparseable.map((u) => ({ ...u, model: p.model })));

	for (const plan of plans) {
		console.log(
			`[${plan.model}] ${plan.total} record(s), ${plan.filled} with ssn, ${plan.valid} already YYMMDD-XXXX, ${plan.updates.length} to normalise, ${plan.unparseable.length} unparseable`
		);
		for (const u of plan.unparseable)
			console.log(`  ✗ ${plan.model} ${u.recordId}: shape "${u.shape}" cannot be normalised — fix manually`);
	}

	if (unparseable.length) {
		console.error(
			`\n✗ ${unparseable.length} record(s) cannot be normalised. Validators NOT tightened — fix those records first.`
		);
		process.exitCode = 1;
		return;
	}

	if (!apply) {
		console.log(`\nDry run against "${environment}". Re-run with --apply to write changes.`);
		return;
	}

	for (const plan of plans) {
		for (const update of plan.updates) {
			await client.items.update(update.recordId, { [FIELD_API_KEY]: update.normalized });
		}
		if (plan.updates.length)
			console.log(`✓ Normalised ssn on ${plan.updates.length} ${plan.model} record(s)`);

		const validators = {
			...plan.existingValidators,
			format: { custom_pattern: SSN_PATTERN_SOURCE, description: DESCRIPTION },
		};
		await client.fields.update(plan.fieldId, { validators: validators as any });
		console.log(
			`✓ Tightened ${plan.model}.${FIELD_API_KEY} validator to YYMMDD-XXXX (${SSN_PATTERN_SOURCE})`
		);
	}

	console.log(`\nDone. Changes applied in environment "${environment}".`);
}

run().catch((err) => {
	console.error(err);
	process.exit(1);
});

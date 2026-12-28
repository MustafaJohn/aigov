import test from 'node:test';
import assert from 'node:assert/strict';
import { detectEntities } from './detector';
import { checkOutbound } from './guard';
import { ibanMod97Ok } from './patterns';
import { Block, DocumentIR } from '../types';

function makeDoc(blocks: string[], docId = 'test_doc'): DocumentIR {
  const irBlocks: Block[] = blocks.map((text, i) => ({
    id: `b_${i}`,
    type: 'paragraph',
    text,
    visibility: 'visible',
    locator: { line: i },
    order: i,
  }));
  return {
    doc_id: docId,
    source: {
      format: 'txt',
      filename: `${docId}.txt`,
      size_bytes: blocks.join('\n').length,
      sha256: '0'.repeat(64),
      pages_or_sheets: 1,
    },
    metadata: [],
    blocks: irBlocks,
    report: {
      status: 'READY',
      summary: 'ok',
      pages_or_sheets: 1,
      total_blocks: irBlocks.length,
      warnings: [],
      hidden_items_count: 0,
    },
  };
}

function maskDoc(ir: DocumentIR, entities: ReturnType<typeof detectEntities>['entities']): string {
  return ir.blocks
    .map((b) => {
      let text = b.text;
      const list = entities
        .filter((e) => e.block_id === b.id && e.is_active)
        .sort((a, b2) => b2.start - a.start);
      for (const e of list) {
        text = text.slice(0, e.start) + e.placeholder + text.slice(e.end);
      }
      return text;
    })
    .join('\n\n');
}

function assertMasked(ir: DocumentIR, entities: ReturnType<typeof detectEntities>['entities'], expected: string[], typeCheck?: Record<string, string>) {
  for (const needle of expected) {
    const found = entities.find((e) => e.text.includes(needle) || needle.includes(e.text) && e.text.length >= Math.min(needle.length, 6));
    assert.ok(
      found && entities.some((e) => {
        const block = ir.blocks.find((b) => b.id === e.block_id);
        if (!block) return false;
        const pos = block.text.indexOf(needle);
        return pos !== -1 && e.start <= pos && pos + needle.length <= e.end;
      }),
      `Expected ${JSON.stringify(needle)} to be fully masked. Got: ${JSON.stringify(entities.map((e) => `${e.type}:${e.text}`))}`
    );
    if (typeCheck && typeCheck[needle]) {
      const exact = entities.find((e) => e.text.includes(needle) && e.type === typeCheck[needle]);
      assert.ok(
        exact,
        `Expected ${JSON.stringify(needle)} to have type ${typeCheck[needle]}. Got: ${JSON.stringify(entities.map((e) => `${e.type}:${e.text}`))}`
      );
    }
  }
}

test('IBAN MOD-97 checksum validator works on valid and invalid IBANs', () => {
  assert.equal(ibanMod97Ok('GB29 NWBK 6016 1331 9268 19'), true);
  assert.equal(ibanMod97Ok('DE89 3704 0044 0532 0130 00'), true);
  assert.equal(ibanMod97Ok('GB82 WEST 1234 5698 7654 32'), true);
  assert.equal(ibanMod97Ok('GB00 NWBK 6016 1331 9268 19'), false);
  assert.equal(ibanMod97Ok('NOTANIBAN123456'), false);
});

test('Bank statement: Account Number, Sort Code, IBAN, SWIFT/BIC, Roll No, Routing/IFSC/BSB', () => {
  const ir = makeDoc([
    'Monzo Bank Statement',
    'Account Holder: Priya Nair',
    'Account Number: 1234 5678',
    'Sort Code: 04-00-75',
    'IBAN: GB29 NWBK 6016 1331 9268 19',
    'SWIFT / BIC: MONZGB2L',
    'Alternative unlabelled UK transfer: DE89 3704 0044 0532 0130 00 and BARCGB22XXX',
    'International Account No: 00048291038472',
    'Building Society Roll Number: 12345-67890',
    'IFSC Code: HDFC0001234 | BSB: 062-000 | Routing Number: 021000021',
    'Old statement: 20-45-12 / 87654321 and compact Sort Code: 204512',
    'Card ending in 4321? Account ending in 9876',
    'Nationwide Building Society and Starling Bank and Revolut Ltd',
  ]);
  const res = detectEntities(ir);
  assertMasked(
    ir,
    res.entities,
    [
      'Monzo Bank',
      'Priya Nair',
      '1234 5678',
      '04-00-75',
      'GB29 NWBK 6016 1331 9268 19',
      'MONZGB2L',
      'DE89 3704 0044 0532 0130 00',
      'BARCGB22XXX',
      '00048291038472',
      'HDFC0001234',
      '062-000',
      '021000021',
      '20-45-12',
      '87654321',
      '204512',
      'ending in 9876',
      'Nationwide Building Society',
      'Starling Bank',
      'Revolut Ltd',
    ],
    {
      '1234 5678': 'ACCOUNT_NUMBER',
      '04-00-75': 'SORT_CODE',
      'GB29 NWBK 6016 1331 9268 19': 'IBAN',
      'MONZGB2L': 'SWIFT_BIC',
      'DE89 3704 0044 0532 0130 00': 'IBAN',
      'BARCGB22XXX': 'SWIFT_BIC',
      'HDFC0001234': 'ROUTING_CODE',
      '062-000': 'ROUTING_CODE',
      '021000021': 'ROUTING_CODE',
    }
  );

  // Synthetic IBAN under explicit label is also caught
  const synth = makeDoc(['IBAN - GB12 ABCD 1234 5678 9012 34', 'SWIFT Code | NWBKGB2L']);
  const sRes = detectEntities(synth);
  assertMasked(synth, sRes.entities, ['GB12 ABCD 1234 5678 9012 34', 'NWBKGB2L'], {
    'GB12 ABCD 1234 5678 9012 34': 'IBAN',
    'NWBKGB2L': 'SWIFT_BIC',
  });

  // Gate parity: redacting everything passes outbound guard
  const masked = maskDoc(ir, res.entities);
  const gate = checkOutbound({
    doc_id: ir.doc_id,
    protected_text: masked,
    active_entities: res.entities,
    user_prompt: 'Summarise this bank statement.',
  });
  assert.equal(gate.passed, true, `Gate blocked redacted bank statement: ${gate.leaked_items.join('; ')}`);
});

test('Lawyer feedback: DOB and Student ID across all form punctuation & formats', () => {
  const ir = makeDoc([
    'DOB: 14/03/1998',
    'D.O.B - 05-11-2001',
    'D/O/B | 1995-08-22',
    'Date of Birth (DD/MM/YYYY): 09 / 04 / 1990',
    'Date of Birth: March 14, 1998',
    'Birth Date = 14-Mar-1998',
    'DOB: 14031998',
    'Student ID: 20248831',
    'Student ID - S1234567',
    'Student ID | 1902 8374',
    'Student Number = KCL2025091',
    'UCAS Personal ID: 1234-567-890',
    'ULN: 9876543210',
    'Enrolment No.: ENR-445566',
  ]);
  const res = detectEntities(ir);
  assertMasked(
    ir,
    res.entities,
    [
      '14/03/1998',
      '05-11-2001',
      '1995-08-22',
      '09 / 04 / 1990',
      'March 14, 1998',
      '14-Mar-1998',
      '14031998',
      '20248831',
      'S1234567',
      '1902 8374',
      'KCL2025091',
      '1234-567-890',
      '9876543210',
      'ENR-445566',
    ],
    {
      '14/03/1998': 'DATE_OF_BIRTH',
      '05-11-2001': 'DATE_OF_BIRTH',
      '1995-08-22': 'DATE_OF_BIRTH',
      '09 / 04 / 1990': 'DATE_OF_BIRTH',
      'March 14, 1998': 'DATE_OF_BIRTH',
      '14-Mar-1998': 'DATE_OF_BIRTH',
      '14031998': 'DATE_OF_BIRTH',
    }
  );
  const gate = checkOutbound({
    doc_id: ir.doc_id,
    protected_text: maskDoc(ir, res.entities),
    active_entities: res.entities,
    user_prompt: 'Check this student form.',
  });
  assert.equal(gate.passed, true, `Gate blocked redacted student form: ${gate.leaked_items.join('; ')}`);
});

test('Identity, Immigration, AML/KYC docs: Passport, MRZ, BRP, Driving Licence, Share Code, HMRC', () => {
  const ir = makeDoc([
    'Passport Number (UK): 534829104',
    'P<GBRNAR<<PRIYA<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<',
    '5348291042GBR9803148F3303142<<<<<<<<<<<<<<04',
    'Driving Licence No: NAIRS980314PN9AB',
    'BRP Number: ZU1234567',
    'Share Code: W9A 2B3 C4D',
    'Home Office Ref: G1234567/1',
    'CoS Number: C2G12345678',
    'UAN: 3434-0459-5933-5591',
    'GWF071234567',
    'IHS204518736',
    'National Insurance No: QQ-12-34-56-C',
    'UTR: 12345 67890',
    'PAYE Ref: 123/AB45678',
    'Aadhaar: 2345 6789 0123 | PAN: ABCDE1234F | SSN: 123-45-6789',
  ]);
  const res = detectEntities(ir);
  assertMasked(ir, res.entities, [
    '534829104',
    'P<GBRNAR<<PRIYA<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<',
    'NAIRS980314PN9AB',
    'ZU1234567',
    'W9A 2B3 C4D',
    'G1234567/1',
    'C2G12345678',
    '3434-0459-5933-5591',
    'GWF071234567',
    'IHS204518736',
    'QQ-12-34-56-C',
    '12345 67890',
    '123/AB45678',
    '2345 6789 0123',
    'ABCDE1234F',
    '123-45-6789',
  ]);
});

test('Civil Status, Vetting, Utilities, Property, Litigation & Medical records', () => {
  const ir = makeDoc([
    'GRO Ref: 123456/78',
    'Date of Marriage: 12 June 2019',
    'Decree Absolute Date: 04/10/2024',
    'DBS Certificate Number: 0012 3456 7890',
    'ACRO Ref: 2024-881234',
    'PNC ID: 20/123456A',
    'Firearms Certificate No: FC-998877',
    'Council Tax Account No: 401234567',
    'MPAN: 12 3456 7890 123',
    'MPRN: 9876543210',
    'Payroll No: PR-44821',
    'Title Number: NGL123456',
    'LPA Ref: M123-4567-8901',
    'Family Court Case: BV24D12345',
    'NHS Number: 485 777 3456',
    'Mortgage Account No: 7788 9900 1122',
  ]);
  const res = detectEntities(ir);
  assertMasked(ir, res.entities, [
    '123456/78',
    '12 June 2019',
    '04/10/2024',
    '0012 3456 7890',
    '2024-881234',
    '20/123456A',
    'FC-998877',
    '401234567',
    '12 3456 7890 123',
    '9876543210',
    'PR-44821',
    'NGL123456',
    'M123-4567-8901',
    'BV24D12345',
    '485 777 3456',
    '7788 9900 1122',
  ]);
});

test('Cross-block PDF/DOCX table layout: label in block N, value in block N+1', () => {
  const ir = makeDoc([
    'Account Number',
    '8765 4321',
    'Sort Code',
    '20-45-67',
    'IBAN',
    'GB29 NWBK 6016 1331 9268 19',
    'SWIFT/BIC',
    'NWBKGB2L',
    'Date of Birth (DD/MM/YYYY)',
    '14/03/1998',
    'Student ID',
    '20248831',
    'DBS Certificate Number',
    '0012 3456 7890',
    'Passport Number',
    'P9182736',
  ]);
  const res = detectEntities(ir);
  assertMasked(
    ir,
    res.entities,
    [
      '8765 4321',
      '20-45-67',
      'GB29 NWBK 6016 1331 9268 19',
      'NWBKGB2L',
      '14/03/1998',
      '20248831',
      '0012 3456 7890',
      'P9182736',
    ],
    {
      '8765 4321': 'ACCOUNT_NUMBER',
      '20-45-67': 'SORT_CODE',
      'GB29 NWBK 6016 1331 9268 19': 'IBAN',
      'NWBKGB2L': 'SWIFT_BIC',
      '14/03/1998': 'DATE_OF_BIRTH',
      '20248831': 'REFERENCE',
      '0012 3456 7890': 'REFERENCE',
      'P9182736': 'PASSPORT',
    }
  );
});

test('Outbound guard catches unredacted IBAN, SWIFT, Account No, DOB, and Student ID even without entities list', () => {
  const leaks = [
    'IBAN: GB29 NWBK 6016 1331 9268 19',
    'GB29 NWBK 6016 1331 9268 19',
    'SWIFT: BARCGB22',
    'BARCGB22',
    'Account Number: 1234 5678',
    'DOB: 14/03/1998',
    'Student ID - S1234567',
    'IFSC: HDFC0001234',
  ];
  for (const snippet of leaks) {
    const out = checkOutbound({
      doc_id: 'guard_test',
      protected_text: snippet,
      active_entities: [],
      user_prompt: 'Summarise.',
    });
    assert.equal(out.passed, false, `Expected outbound guard to block ${JSON.stringify(snippet)}`);
  }
});

test('No false positives on ordinary legal prose, dates, ISBNs, or plain English words', () => {
  const ir = makeDoc([
    'Under the Pensions Order 2005, the hearing is listed for 12-03-26 and 12 03 26.',
    'The Agreement covers transfers, payments, statement, document, services, and requests.',
    'ISBN 9780140449136. Batch 20261014. Paid £2,070.00 on 14/10/2026. Paragraphs 12-14 and 101-105.',
    'SWIFT transfers and IBAN rules apply. Passport Holder must sign. Driving Licence Photocard.',
    'Between 2019 and 2020. Section 43B of the Employment Rights Act 1996. Directive 95/46/EC.',
  ]);
  const res = detectEntities(ir);
  const badTypes = new Set(['IBAN', 'SWIFT_BIC', 'ROUTING_CODE', 'ACCOUNT_NUMBER', 'SORT_CODE', 'DATE_OF_BIRTH', 'PASSPORT', 'DRIVING_LICENCE', 'MRZ']);
  const hits = res.entities.filter((e) => badTypes.has(e.type));
  assert.deepEqual(
    hits.map((e) => `${e.type}:${e.text}`),
    [],
    `Unexpected false positives: ${JSON.stringify(hits.map((e) => `${e.type}:${e.text}`))}`
  );
  assert.equal(
    res.entities.some((e) => e.text === '2005' || e.text === '1996' || e.text === '2019' || e.text === '9780140449136'),
    false
  );
});

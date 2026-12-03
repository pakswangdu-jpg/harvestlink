import { beforeEach, describe, expect, it, vi } from 'vitest';

const FARMER_ID = '10000000-0000-4000-8000-000000000023';
const STAKEHOLDER_ID = '20000000-0000-4000-8000-000000000023';
const PRODUCT_ID = '30000000-0000-4000-8000-000000000023';
const DONATION_ID = '40000000-0000-4000-8000-000000000023';
const CONVERSATION_ID = '60000000-0000-4000-8000-000000000023';

const farmerProfile = {
  id: FARMER_ID,
  role: 'farmer',
  name: 'Pedro Reyes',
  farm_name: 'Cebu Upland Harvest Farm',
  municipality: 'Balamban',
  verification_status: 'verified',
  account_status: 'active',
};

const stakeholderProfile = {
  id: STAKEHOLDER_ID,
  role: 'stakeholder',
  name: 'Cebu Community Food Bank',
  organization_name: 'Cebu Community Food Bank',
  municipality: 'Cebu City',
  verification_status: 'verified',
  account_status: 'active',
};

const db = {
  profiles: [farmerProfile, stakeholderProfile],
  donations: [],
  direct_conversations: [],
  messages: [],
};

let activeProfile = stakeholderProfile;
const notifications = [];
let messageSequence = 0;

function createQuery(table) {
  const filters = [];
  let operation = 'select';
  let insertPayload = null;
  let sortSpec = null;
  let rowLimit = null;

  const applyFilters = (rows) => {
    let result = rows.filter((row) => filters.every((fn) => fn(row)));
    if (sortSpec) {
      const { column, ascending } = sortSpec;
      result = [...result].sort((a, b) => {
        const av = String(a[column] || '');
        const bv = String(b[column] || '');
        return ascending ? av.localeCompare(bv) : bv.localeCompare(av);
      });
    } else {
      result = [...result];
    }
    if (rowLimit != null) result = result.slice(0, rowLimit);
    return result;
  };

  const chain = {
    select() {
      if (operation !== 'insert') operation = 'select';
      return chain;
    },
    insert(payload) {
      operation = 'insert';
      insertPayload = payload;
      return chain;
    },
    eq(column, value) {
      filters.push((row) => row[column] === value);
      return chain;
    },
    lt(column, value) {
      filters.push((row) => String(row[column] || '') < String(value));
      return chain;
    },
    order(column, { ascending = true } = {}) {
      sortSpec = { column, ascending };
      return chain;
    },
    limit(count) {
      rowLimit = count;
      return chain;
    },
    maybeSingle() {
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows[0] || null, error: null });
    },
    single() {
      if (operation === 'insert' && table === 'messages') {
        messageSequence += 1;
        const createdAt = new Date(Date.parse('2026-12-01T10:00:00.000Z') + messageSequence * 1000).toISOString();
        const saved = {
          id: `70000000-0000-4000-8000-0000000000${String(messageSequence).padStart(2, '0')}`,
          order_id: null,
          context_order_id: null,
          edited: false,
          deleted: false,
          read: false,
          created_at: createdAt,
          ...insertPayload,
        };
        db.messages.push(saved);
        return Promise.resolve({ data: { ...saved }, error: null });
      }
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows[0] || null, error: rows[0] ? null : { message: 'Not found' } });
    },
    then(resolve, reject) {
      const rows = applyFilters(db[table] || []);
      return Promise.resolve({ data: rows, error: null }).then(resolve, reject);
    },
  };
  return chain;
}

const mockRpc = vi.fn(async (fnName, args) => {
  if (fnName === 'ensure_direct_conversation') {
    let conv = db.direct_conversations.find(
      (c) => c.participant_one_id === args.user_a && c.participant_two_id === args.user_b,
    );
    if (!conv) {
      conv = {
        id: CONVERSATION_ID,
        participant_one_id: args.user_a,
        participant_two_id: args.user_b,
      };
      db.direct_conversations.push(conv);
    }
    return { data: conv.id, error: null };
  }
  return { data: null, error: { message: `Unhandled RPC ${fnName}` } };
});

vi.mock('../../backend/src/lib/supabaseClient.js', () => ({
  supabaseAdmin: {
    from: (table) => createQuery(table),
    rpc: mockRpc,
  },
}));
vi.mock('../../backend/src/lib/notify.js', () => ({
  createNotification: vi.fn(async (payload) => {
    notifications.push(payload);
    return payload;
  }),
}));
vi.mock('../../backend/src/lib/messageTts.js', () => ({
  synthesizeSpeechBuffer: vi.fn(),
}));
vi.mock('../../backend/src/lib/messageTranslate.js', () => ({
  translateChatMessage: vi.fn(),
}));

const {
  listMessages: listMessagesController,
  sendMessage: sendMessageController,
} = await import('../../backend/src/controllers/messages.controller.js');

async function invokeController(handler, { body = {}, params = {}, query = {} } = {}) {
  let payload;
  const res = {
    statusCode: 200,
    setHeader: vi.fn(),
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      payload = data;
      return this;
    },
  };
  await handler({ profile: activeProfile, body, params, query }, res);
  return payload;
}

vi.mock('../../src/services/apiClient.js', () => ({
  apiClient: {
    post: vi.fn((path, body) => {
      if (path === '/messages') return invokeController(sendMessageController, { body });
      throw new Error(`Unexpected POST ${path}`);
    }),
    get: vi.fn((path) => {
      const [base, qs = ''] = path.split('?');
      const query = Object.fromEntries(new URLSearchParams(qs).entries());
      if (base === '/messages') return invokeController(listMessagesController, { query });
      throw new Error(`Unexpected GET ${path}`);
    }),
  },
}));

const { getDirectMessages, sendDirectMessage } = await import('../../src/services/messageService.js');

describe('INT-023 – Donation Communication', () => {
  beforeEach(() => {
    notifications.length = 0;
    messageSequence = 0;
    db.direct_conversations = [];
    db.messages = [];
    db.donations = [{
      id: DONATION_ID,
      product_id: PRODUCT_ID,
      product_name: 'Cabbage',
      description: 'Fresh surplus cabbage crates',
      unit: 'kg',
      quantity: 20,
      available_quantity: 20,
      location: 'Balamban',
      image_url: 'https://storage.harvestlink.test/products/cabbage.jpg',
      expiration_date: '2027-06-30',
      expiration_at: '2027-06-30T10:00:00.000Z',
      farmer_id: FARMER_ID,
      farmer_name: farmerProfile.farm_name,
      status: 'available',
    }];
    activeProfile = stakeholderProfile;
    mockRpc.mockClear();
  });

  it('Stakeholder sends a donation inquiry and Farmer replies in the same conversation linked to the donation', async () => {
    const startedAt = performance.now();
    let actualResult = '';
    let result = 'Failed';

    try {
      activeProfile = stakeholderProfile;
      const inquiry = await sendDirectMessage(
        FARMER_ID,
        'Hello! Can our food bank pick up 10 kg of your surplus cabbage tomorrow morning?',
        { donationContext: { donationId: DONATION_ID } },
      );
      expect(inquiry.senderId).toBe(STAKEHOLDER_ID);
      expect(inquiry.recipientId).toBe(FARMER_ID);
      expect(inquiry.conversationId).toBe(CONVERSATION_ID);
      expect(inquiry.donationContext?.donationId).toBe(DONATION_ID);

      activeProfile = farmerProfile;
      const farmerInbox = await getDirectMessages(STAKEHOLDER_ID);
      expect(farmerInbox.conversationId).toBe(CONVERSATION_ID);
      expect(farmerInbox.messages).toHaveLength(1);
      expect(farmerInbox.messages[0].text).toContain('surplus cabbage');
      expect(farmerInbox.messages[0].donationContext?.donationId).toBe(DONATION_ID);

      const reply = await sendDirectMessage(
        STAKEHOLDER_ID,
        'Yes, 10 kg is ready for pickup at 8:00 AM at Cebu Upland Harvest Farm.',
        { donationContext: { donationId: DONATION_ID } },
      );
      expect(reply.senderId).toBe(FARMER_ID);
      expect(reply.recipientId).toBe(STAKEHOLDER_ID);
      expect(reply.conversationId).toBe(CONVERSATION_ID);
      expect(reply.donationContext?.donationId).toBe(DONATION_ID);

      activeProfile = stakeholderProfile;
      const stakeholderThread = await getDirectMessages(FARMER_ID);
      expect(stakeholderThread.conversationId).toBe(CONVERSATION_ID);
      expect(stakeholderThread.messages).toHaveLength(2);
      expect(stakeholderThread.messages[0].id).toBe(inquiry.id);
      expect(stakeholderThread.messages[0].senderId).toBe(STAKEHOLDER_ID);
      expect(stakeholderThread.messages[0].donationContext?.donationId).toBe(DONATION_ID);
      expect(stakeholderThread.messages[1].id).toBe(reply.id);
      expect(stakeholderThread.messages[1].senderId).toBe(FARMER_ID);
      expect(stakeholderThread.messages[1].donationContext?.donationId).toBe(DONATION_ID);
      expect(notifications.some((n) => n.userId === FARMER_ID && n.type === 'message')).toBe(true);
      expect(notifications.some((n) => n.userId === STAKEHOLDER_ID && n.type === 'message')).toBe(true);

      actualResult = `Conversation ${stakeholderThread.conversationId} contains ${stakeholderThread.messages.length} messages (Stakeholder inquiry + Farmer reply), both linked to donationId=${DONATION_ID} and delivered to the correct recipient accounts.`;
      result = 'Passed';
    } catch (error) {
      actualResult = error?.message || String(error);
      result = 'Failed';
      throw error;
    } finally {
      const durationMs = Math.round(performance.now() - startedAt);
      console.log([
        'Proponent: Chad Cyril Lagada',
        'Module Name: Farmer–Stakeholder Integration',
        'Unit Name: Donation Communication',
        'Test Case ID: INT-023',
        'Test Case Description: Stakeholder sends a donation inquiry; farmer replies.',
        'Expected Result: Messages reach the correct accounts in the same conversation.',
        `Actual Result: ${actualResult}`,
        `Result: ${result}`,
        `Duration: ${durationMs}ms`,
      ].join('\n'));
    }
  });
});

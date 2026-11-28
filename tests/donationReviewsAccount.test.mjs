import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { serializeRaterProfile, serializeRating } from '../backend/src/lib/serialize.js';

test('serializeRaterProfile exposes stakeholder account details without leaking private credentials', () => {
  const stakeholder = serializeRaterProfile({
    id: 'stakeholder-1',
    role: 'stakeholder',
    name: 'Maria Santos',
    email: 'private@example.com',
    avatar_url: 'https://cdn.example.com/org.png',
    verification_status: 'verified',
    organization_name: 'Cebu Food Bank',
    organization_type: 'NGO',
    contact_person: 'Operations Lead',
    municipality: 'Mandaue City',
    barangay: 'Centro',
    address: 'A.S. Fortuna St, Mandaue City',
    contact_number: '09171234567',
    organization_description: 'Community food rescue partner.',
    partnership_description: 'Distributes surplus produce to local families.',
    accreditation_file_url: 'https://private.example.com/doc.pdf',
    last_active_at: '2026-11-21T08:00:00Z',
  });

  assert.equal(stakeholder.organizationName, 'Cebu Food Bank');
  assert.equal(stakeholder.name, 'Maria Santos');
  assert.equal(stakeholder.organizationType, 'NGO');
  assert.equal(stakeholder.contactPerson, 'Operations Lead');
  assert.equal(stakeholder.municipality, 'Mandaue City');
  assert.equal(stakeholder.barangay, 'Centro');
  assert.equal(stakeholder.contactNumber, '09171234567');
  assert.equal(stakeholder.organizationDescription, 'Community food rescue partner.');
  assert.equal(stakeholder.partnershipDescription, 'Distributes surplus produce to local families.');
  assert.equal('email' in stakeholder, false);
  assert.equal('accreditationFile' in stakeholder, false);

  const buyer = serializeRaterProfile({
    id: 'buyer-1',
    role: 'buyer',
    name: 'Juan Buyer',
    email: 'buyer@example.com',
    contact_number: '09179999999',
    address: 'Private Home St',
    municipality: 'Cebu City',
  });
  assert.equal(buyer.name, 'Juan Buyer');
  assert.equal(buyer.municipality, 'Cebu City');
  assert.equal('contactNumber' in buyer, false);
  assert.equal('address' in buyer, false);
  assert.equal('email' in buyer, false);
});

test('serializeRating attaches enriched rater account and productName while staying backward compatible', () => {
  const base = serializeRating({
    id: 'rating-1',
    farmer_id: 'farmer-1',
    product_id_snapshot: 'prod-1',
    rater_id: 'stakeholder-1',
    rater_role: 'stakeholder',
    order_id: null,
    rating: 5,
    comment: 'thank you po',
    created_at: '2026-11-21T09:00:00Z',
  });
  assert.equal(base.raterId, 'stakeholder-1');
  assert.equal('rater' in base, false);

  const enriched = serializeRating({
    id: 'rating-1',
    farmer_id: 'farmer-1',
    product_id_snapshot: 'prod-1',
    rater_id: 'stakeholder-1',
    rater_role: 'stakeholder',
    order_id: null,
    rating: 5,
    comment: 'thank you po',
    created_at: '2026-11-21T09:00:00Z',
  }, {
    rater: { id: 'stakeholder-1', role: 'stakeholder', organizationName: 'Cebu Food Bank', name: 'Maria Santos' },
    productName: 'Carrot',
  });
  assert.equal(enriched.rater.organizationName, 'Cebu Food Bank');
  assert.equal(enriched.productName, 'Carrot');
});

test('Farmer donation reviews UI shows stakeholder reviewer account, account modal, and direct messaging', async () => {
  const [donationReviews, farmerReviews, ratingsController, profilesController] = await Promise.all([
    readFile(new URL('../src/features/farmer/DonationReviewsReceived.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/features/farmer/FarmerReviewsPanel.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../backend/src/controllers/ratings.controller.js', import.meta.url), 'utf8'),
    readFile(new URL('../backend/src/controllers/profiles.controller.js', import.meta.url), 'utf8'),
  ]);

  assert.match(donationReviews, /getUserById/);
  assert.match(donationReviews, /View account/);
  assert.match(donationReviews, /eyebrow="Stakeholder account"/);
  assert.match(donationReviews, /Verified Stakeholder/);
  assert.match(donationReviews, /\/messages\/direct\/\$\{review\.raterId\}/);
  assert.match(donationReviews, /\/messages\/direct\/\$\{selectedStakeholderId\}/);
  assert.match(donationReviews, /organizationDescription/);
  assert.match(donationReviews, /partnershipDescription/);

  assert.match(farmerReviews, /rater\?\.avatarUrl/);
  assert.match(farmerReviews, /stakeholderAccountMeta/);
  assert.match(farmerReviews, /Message stakeholder/);

  assert.match(ratingsController, /enrichRatings\(data\)/);
  assert.match(profilesController, /if \(data\.role === 'stakeholder'\)/);
});

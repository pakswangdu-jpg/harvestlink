function serializeCoordinates(row) {
  const isCoordinateValue = (value) => (
    typeof value === 'number'
    || (typeof value === 'string' && value.trim() !== '')
  ) && Number.isFinite(Number(value));

  if (!isCoordinateValue(row.latitude) || !isCoordinateValue(row.longitude)) {
    return { latitude: null, longitude: null };
  }

  const latitude = Number(row.latitude);
  const longitude = Number(row.longitude);
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return { latitude: null, longitude: null };
  }

  return { latitude, longitude };
}

export function serializeProfile(row) {
  if (!row) return null;
  return {
    id: row.id,
    role: row.role,
    email: row.email,
    firstName: row.first_name,
    middleName: row.middle_name,
    lastName: row.last_name,
    name: row.name,
    contactNumber: row.contact_number,
    address: row.address,
    zipCode: row.zip_code,
    municipality: row.municipality,
    ...serializeCoordinates(row),
    accountStatus: row.account_status,
    inactivitySuspendedAt: row.inactivity_suspended_at || null,
    avatarUrl: row.avatar_url || null,
    farmName: row.farm_name,
    birthday: row.birthday,
    govIdFile: row.gov_id_file_url,
    verificationStatus: row.verification_status,
    verificationAcknowledged: row.verification_acknowledged,
    verifiedAt: row.verified_at,
    verificationRejectionReason: row.verification_rejection_reason || null,
    organizationName: row.organization_name,
    organizationType: row.organization_type,
    contactPerson: row.contact_person,
    accreditationFile: row.accreditation_file_url,
    organizationDescription: row.organization_description,
    barangay: row.barangay,
    partnershipDescription: row.partnership_description,
    gcashAccountName: row.gcash_account_name || null,
    gcashNumber: row.gcash_number || null,
    gcashQrUrl: row.gcash_qr_url || null,
    lastActiveAt: row.last_active_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}




export function serializeProduct(row, farmerInfo = {}) {
  if (!row) return null;
  const {
    farmerName = null, farmerFarmName = null, farmerVerified = false, farmerRating = null, farmerRatingCount = 0,
    farmerGcashEnabled = false,
  } = farmerInfo;
  return {
    id: row.id,
    farmerId: row.farmer_id,
    farmerName,
    farmerFarmName,
    farmerVerified,
    farmerRating,
    farmerRatingCount,
    farmerGcashEnabled,
    name: row.name,
    category: row.category,
    grade: row.grade,
    sellingType: row.selling_type,
    moq: row.moq == null ? null : Number(row.moq),
    price: Number(row.price),
    priceUpdatedAt: row.price_updated_at ?? null,
    wholesalePrice: row.wholesale_price == null ? null : Number(row.wholesale_price),
    wholesaleMinQuantity: row.wholesale_min_quantity == null ? null : Number(row.wholesale_min_quantity),
    unit: row.unit,
    kgPerUnit: row.kg_per_unit == null ? null : Number(row.kg_per_unit),
    quantity: Number(row.quantity),
    reservedQuantity: Number(row.reserved_quantity || 0),
    soldQuantity: Number(row.sold_quantity || 0),
    location: row.location,
    description: row.description,
    image: row.image_url || row.image_urls?.[0] || '',
    imageUrls: Array.isArray(row.image_urls) && row.image_urls.length
      ? row.image_urls
      : row.image_url ? [row.image_url] : [],
    status: row.status,
    originalPrice: row.original_price == null ? null : Number(row.original_price),
    discountPercent: row.discount_percent == null ? null : Number(row.discount_percent),
    priceReview: row.price_review,
    costPrice: row.cost_price == null ? null : Number(row.cost_price),
    expirationDate: row.expiration_date,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function serializeOrder(row) {
  if (!row) return null;
  return {
    id: row.id,
    trackingId: row.tracking_id || null,
    ...(row.lalamove_quote_status ? {
      lalamoveQuoteStatus: row.lalamove_quote_status,
      lalamoveQuotedAt: row.lalamove_quoted_at || null,
      lalamoveAcceptedAt: row.lalamove_accepted_at || null,
      lalamoveAcceptedTotal: row.lalamove_accepted_total == null ? null : Number(row.lalamove_accepted_total),
    } : {}),
    productId: row.product_id_snapshot || row.product_id,
    productIdSnapshot: row.product_id_snapshot || row.product_id || null,
    productName: row.product_name,
    productImageUrl: row.product_image_url || null,
    unit: row.unit,
    unitPrice: Number(row.unit_price),
    unitCostPrice: row.unit_cost_price == null ? null : Number(row.unit_cost_price),
    farmerId: row.farmer_id,
    farmerName: row.farmer_name,
    farmerAvatarUrl: row.farmer_avatar_url || null,
    farmerFarmName: row.farmer_farm_name || null,
    farmerVerificationStatus: row.farmer_verification_status || null,
    buyerId: row.buyer_id,
    buyerName: row.buyer_name,
    buyerAvatarUrl: row.buyer_avatar_url || null,
    quantity: Number(row.quantity),
    stockState: row.stock_state || null,
    deliveryFee: Number(row.delivery_fee || 0),



    deliveryDistanceKm: row.delivery_distance_km == null ? null : Number(row.delivery_distance_km),
    deliveryDurationMinutes: row.delivery_duration_minutes == null ? null : Number(row.delivery_duration_minutes),
    deliveryFeeTier: row.delivery_fee_tier || null,
    totalAmount: Number(row.total_amount),
    message: row.message || '',
    cancellationReason: row.cancellation_reason || null,
    rejectionReason: row.rejection_reason || null,
    paymentMethod: row.payment_method,
    paymentStatus: row.payment_status,



    transactionId: row.transaction_id || null,
    paidAt: row.paid_at || null,
    completedAt: row.completed_at || null,
    paymentReceiptUrl: row.payment_receipt_url || null,


    paymentReferenceNumber: row.payment_reference_number || null,
    paymentSenderName: row.payment_sender_name || null,
    paymentSubmittedAt: row.payment_submitted_at || null,
    paymentNotes: row.payment_notes || null,
    paymentVerificationStatus: row.payment_verification_status || null,
    paymentRejectionReason: row.payment_rejection_reason || null,
    paymentReviewedAt: row.payment_reviewed_at || null,
    deliveryMethod: row.delivery_method,
    deliveryStatus: row.delivery_status,
    sellingType: row.selling_type || 'retail',
    deliveryArrangementStatus: row.delivery_arrangement_status || null,
    deliveryAddress: row.delivery_address || null,
    estimatedPickupTime: row.estimated_pickup_time || null,
    estimatedDeliveryAt: row.estimated_delivery_at || null,
    courierBookingReference: row.courier_booking_reference || null,
    deliveryInstructions: row.delivery_instructions || null,
    deliveryArrangedAt: row.delivery_arranged_at || null,
    buyerConfirmedTotalAt: row.buyer_confirmed_total_at || null,
    buyerConfirmedTotal: row.buyer_confirmed_total == null ? null : Number(row.buyer_confirmed_total),
    originMunicipality: row.origin_municipality,
    deliveryMunicipality: row.delivery_municipality,
    status: row.status,
    currentLat: row.current_lat == null ? null : Number(row.current_lat),
    currentLng: row.current_lng == null ? null : Number(row.current_lng),
    currentHeading: row.current_heading == null ? null : Number(row.current_heading),
    currentSpeed: row.current_speed == null ? null : Number(row.current_speed),
    trackedDistanceKm: row.tracked_distance_km == null ? null : Number(row.tracked_distance_km),
    trackedDurationSeconds: row.tracked_duration_seconds == null ? null : Number(row.tracked_duration_seconds),
    currentAccuracy: row.current_accuracy == null ? null : Number(row.current_accuracy),
    locationUpdatedAt: row.location_updated_at,
    transitStartedAt: row.transit_started_at,
    vehiclePlateNumber: row.vehicle_plate_number || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function serializeDelivery(row) {
  if (!row) return null;
  return {
    id: row.id,
    orderId: row.order_id,
    courierCompany: row.courier_company,
    driverName: row.driver_name,
    driverPhone: row.driver_phone,
    vehicleType: row.vehicle_type,
    vehiclePlate: row.vehicle_plate_number || null,
    handedOverAt: row.handed_over_at || null,
    bookingReference: row.booking_reference,
    trackingUrl: row.tracking_url,
    estimatedArrival: row.estimated_arrival,
    deliveryStatus: row.delivery_status,


    lalamoveOrderId: row.lalamove_order_id || null,
    lalamoveQuotationId: row.lalamove_quotation_id || null,
    lalamoveStatus: row.lalamove_status || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function serializeDeliveryEvent(row) {
  if (!row) return null;
  return {
    id: row.id,
    orderId: row.order_id,
    status: row.status,
    title: row.title,
    description: row.description,
    occurredAt: row.occurred_at,
    source: row.source,
  };
}

export function serializeMessage(row) {
  if (!row) return null;
  return {
    id: row.id,
    conversationId: row.conversation_id || null,
    orderId: row.order_id,
    contextOrderId: row.context_order_id || null,
    recipientId: row.recipient_id,
    senderId: row.sender_id,
    senderName: row.sender_name,
    senderRole: row.sender_role,
    text: row.text,
    messageType: row.message_type || 'text',
    imageUrl: row.image_url || null,
    fileUrl: row.file_url || null,
    fileName: row.file_name || null,
    replyToId: row.reply_to_id || null,
    productContext: row.context_product_id ? {
      productId: row.context_product_id,
      productName: row.context_product_name || '',
      imageUrl: row.context_product_image_url || null,
      category: row.context_product_category || null,
      farmerId: row.context_product_farmer_id || null,
      farmerName: row.context_product_farmer_name || null,
      availableQuantity: row.context_product_quantity == null ? null : Number(row.context_product_quantity),
      status: row.context_product_status || null,
      unit: row.context_product_unit || null,
      price: row.context_product_price == null ? null : Number(row.context_product_price),
    } : null,
    donationContext: row.context_donation_id ? {
      donationId: row.context_donation_id,
      donationName: row.context_donation_name || '',
      imageUrl: row.context_donation_image_url || null,
      description: row.context_donation_description || '',
      availableQuantity: row.context_donation_quantity == null ? null : Number(row.context_donation_quantity),
      unit: row.context_donation_unit || null,
      location: row.context_donation_location || null,
      expirationAt: row.context_donation_expiration_at || null,
      expirationDate: row.context_donation_expiration_date || null,
      farmerId: row.context_donation_farmer_id || null,
      farmerName: row.context_donation_farmer_name || null,
      status: row.context_donation_status || null,
    } : null,
    edited: Boolean(row.edited),
    deleted: Boolean(row.deleted),
    read: row.read,
    createdAt: row.created_at,
  };
}

export function serializeRaterProfile(row) {
  if (!row) return null;
  const base = {
    id: row.id,
    role: row.role,
    name: row.name || '',
    farmName: row.farm_name || null,
    avatarUrl: row.avatar_url || null,
    verificationStatus: row.verification_status || null,
    organizationName: row.organization_name || null,
    municipality: row.municipality || null,
    lastActiveAt: row.last_active_at || null,
  };
  if (row.role === 'stakeholder') {
    return {
      ...base,
      organizationType: row.organization_type || null,
      contactPerson: row.contact_person || null,
      barangay: row.barangay || null,
      address: row.address || null,
      contactNumber: row.contact_number || null,
      organizationDescription: row.organization_description || null,
      partnershipDescription: row.partnership_description || null,
    };
  }
  return base;
}

export function serializeRating(row, extra = {}) {
  if (!row) return null;
  const { rater = null, productName = null } = extra;
  return {
    id: row.id,
    farmerId: row.farmer_id,
    productId: row.product_id_snapshot || null,
    ...(productName ? { productName } : {}),
    raterId: row.rater_id,
    raterRole: row.rater_role,
    ...(rater ? { rater } : {}),
    orderId: row.order_id,
    rating: row.rating,
    comment: row.comment || '',
    reviewImageUrl: row.review_image_url || row.review_image_urls?.[0] || '',
    reviewImageUrls: Array.isArray(row.review_image_urls) && row.review_image_urls.length
      ? row.review_image_urls
      : row.review_image_url ? [row.review_image_url] : [],
    reviewVideoUrl: row.review_video_url || '',
    createdAt: row.created_at,
  };
}

export function serializeNotification(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    type: row.type,
    title: row.title,
    message: row.message,
    link: row.link,
    read: row.read,
    createdAt: row.created_at,
  };
}

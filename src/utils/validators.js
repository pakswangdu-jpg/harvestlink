import { getFixedKgPerUnit, hasFixedConversion } from './unitConversion';
import { isValidPhilippineMobile } from './philippineMobile';
import { getWholesalePricingErrors } from '../../backend/shared/pricing.js';
import { hasAcceptableRegistrationLocation } from '../../backend/shared/location.js';

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

export function required(value) {
  return String(value ?? '').trim().length > 0;
}

export function toPositiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

const MUNICIPALITY_ZIP_CODES = {
  'Cebu City': ['6000'],
  Consolacion: ['6001'],
  Liloan: ['6002'],
  Compostela: ['6003'],
  'Danao City': ['6004'],
  Carmen: ['6005'],
  Catmon: ['6006'],
  Sogod: ['6007'],
  Borbon: ['6008'],
  Tabogon: ['6009'],
  'Bogo City': ['6010'],
  'San Remigio': ['6011'],
  Medellin: ['6012'],
  Daanbantayan: ['6013'],
  'Mandaue City': ['6014'],
  'Lapu-Lapu City': ['6015'],
  Cordova: ['6017'],
  'San Fernando': ['6018'],
  'Carcar City': ['6019'],
  Sibonga: ['6020'],
  Argao: ['6021'],
  Dalaguete: ['6022'],
  Alcoy: ['6023'],
  Boljoon: ['6024'],
  Oslob: ['6025'],
  Santander: ['6026'],
  Samboan: ['6027'],
  Ginatilan: ['6028'],
  Malabuyoc: ['6029'],
  Alegria: ['6030'],
  Badian: ['6031'],
  Moalboal: ['6032'],
  Alcantara: ['6033'],
  Ronda: ['6034'],
  Dumanjug: ['6035'],
  Barili: ['6036'],
  'Naga City': ['6037'],
  'Toledo City': ['6038'],
  Pinamungajan: ['6039'],
  Balamban: ['6041'],
  Asturias: ['6042'],
  Tuburan: ['6043'],
  'Talisay City': ['6045'],
  Minglanilla: ['6046'],
};

export function isValidZipCode(value, municipality = '') {
  const zipCode = String(value || '').trim();
  if (!/^\d{4}$/.test(zipCode)) return false;
  const acceptedCodes = MUNICIPALITY_ZIP_CODES[String(municipality || '').trim()];
  return !acceptedCodes || acceptedCodes.includes(zipCode);
}







export const MAX_PLAUSIBLE_PRICE_PER_KG = 5000;






function resolvableKgPerUnit(unit, kgPerUnitInput) {
  const fixed = getFixedKgPerUnit(unit);
  if (fixed != null) return fixed;
  const parsed = Number(kgPerUnitInput);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}



function implausiblePerKgMessage(label, amount, kgPerUnit) {
  const numericAmount = Number(amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0 || !kgPerUnit) return null;
  const perKg = numericAmount / kgPerUnit;
  if (perKg <= MAX_PLAUSIBLE_PRICE_PER_KG) return null;
  return `${label} works out to ₱${perKg.toFixed(2)}/kg, which is unrealistically high for produce — please double-check this value.`;
}





function validateContactNumber(values, errors) {
  if (!required(values.contactNumber)) errors.contactNumber = 'Enter a contact number.';
  else if (!isValidPhilippineMobile(values.contactNumber)) errors.contactNumber = 'Please enter a valid Philippine mobile number.';
}

export function validateAuthForm(values, mode) {
  const errors = {};
  if (mode === 'register' && !required(values.firstName)) errors.firstName = 'Enter your first name.';
  if (mode === 'register' && !required(values.lastName)) errors.lastName = 'Enter your last name.';
  if (!required(values.email)) errors.email = 'Enter your email address.';
  else if (!isValidEmail(values.email)) errors.email = 'Enter a valid email address.';
  if (!required(values.password)) errors.password = 'Enter your password.';
  if (mode === 'register') {
    if (!required(values.confirmPassword)) errors.confirmPassword = 'Confirm your password.';
    else if (values.password !== values.confirmPassword) errors.confirmPassword = 'Passwords do not match.';
  }
  if (mode === 'register' && !['farmer', 'buyer', 'stakeholder'].includes(values.role)) {
    errors.role = 'Choose an account type.';
  }
  if (mode === 'register' && !hasAcceptableRegistrationLocation(values)) {
    errors.location = 'Capture your current GPS location to register.';
  }



  if (mode === 'register' && ['farmer', 'buyer'].includes(values.role)) {
    if (!required(values.address)) errors.address = 'Enter your complete address.';
    if (!isValidZipCode(values.zipCode, values.municipality)) errors.zipCode = 'Enter a valid zip code for the selected location.';
  }
  if (mode === 'register' && values.role === 'stakeholder') {
    if (!required(values.organizationName)) errors.organizationName = 'Enter your organization name.';
    if (!required(values.organizationType)) errors.organizationType = 'Choose an organization type.';
    else if (values.organizationType === 'Other' && !required(values.organizationTypeOther)) {
      errors.organizationType = 'Enter your organization type.';
    }
    if (!required(values.organizationDescription)) errors.organizationDescription = 'Briefly describe your organization.';



    if (!required(values.contactPerson)) errors.contactPerson = 'Enter your position or role in the organization.';
    validateContactNumber(values, errors);
    if (!required(values.municipality)) errors.municipality = 'Choose a municipality.';
    if (!required(values.barangay)) errors.barangay = 'Enter your barangay.';
    if (!required(values.partnershipDescription)) {
      errors.partnershipDescription = 'Tell us why your organization wants to partner with HarvestLink.';
    }



    if (!(values.accreditationFile instanceof File)) {
      errors.accreditationFile = 'Upload a verification document to continue.';
    }
  }
  if (mode === 'register' && values.role === 'farmer') {
    if (!required(values.birthday)) errors.birthday = 'Enter your birthday.';
    if (!required(values.farmName)) errors.farmName = 'Enter your farm name.';
    validateContactNumber(values, errors);
    if (!required(values.municipality)) errors.municipality = 'Choose your farm location.';
    if (!(values.govIdFile instanceof File)) {
      errors.govIdFile = 'Upload a proof of certification or government ID to continue.';
    }
  }
  if (mode === 'register' && values.role === 'buyer') {
    validateContactNumber(values, errors);
    if (!required(values.municipality)) errors.municipality = 'Choose your location.';
  }
  return errors;
}





export function validateProductForm(values, availableUnits, existing = null) {
  const errors = {};
  if (!required(values.name)) errors.name = 'Choose or specify a product.';
  if (!required(values.category)) errors.category = 'Choose a category.';
  if (!['A', 'B'].includes(values.grade)) errors.grade = 'Choose a grade.';
  const quantity = toPositiveNumber(values.quantity);
  if (!values.isDonation) {
    if (!['retail', 'wholesale'].includes(values.sellingType)) errors.sellingType = 'Choose a sales type.';
    if (!required(values.price)) errors.price = 'Enter a selling price.';
    else if (toPositiveNumber(values.price) === null) errors.price = 'Price must be greater than 0.';

    if (!required(values.costPrice)) {
      errors.costPrice = 'Enter your cost per unit so your profit can be calculated for this sale.';
    } else if (toPositiveNumber(values.costPrice) === null) {
      errors.costPrice = 'Cost per unit must be greater than 0.';
    }
    if (values.sellingType === 'wholesale') {
      const moq = toPositiveNumber(values.moq);
      if (!required(values.moq)) errors.moq = 'Enter a minimum order quantity.';
      else if (moq === null) errors.moq = 'Minimum order quantity must be greater than 0.';
      else if (quantity !== null && moq > quantity) errors.moq = 'MOQ cannot exceed the quantity available.';

      if (required(values.handlingCostPerOrder)) {
        const handlingCost = Number(values.handlingCostPerOrder);
        if (!Number.isFinite(handlingCost) || handlingCost < 0) {
          errors.handlingCostPerOrder = 'Handling cost cannot be negative.';
        }
      }
      if (required(values.targetProfitMargin)) {
        const margin = Number(values.targetProfitMargin);
        if (!Number.isFinite(margin) || margin <= 0 || margin >= 100) {
          errors.targetProfitMargin = 'Target profit margin must be greater than 0 and less than 100%.';
        }
      }
    }
    if (values.wholesaleEnabled && values.sellingType === 'retail') {
      const retailPrice = Number((Number(values.price) * (1 - (Number(values.discountPercent) || 0) / 100)).toFixed(2));
      Object.assign(errors, getWholesalePricingErrors({ ...values, price: retailPrice }, existing));
    }
  }
  if (!required(values.unit)) errors.unit = 'Choose a unit.';
  else if (Array.isArray(availableUnits) && !availableUnits.includes(values.unit)) errors.unit = 'Choose a unit valid for this product.';
  else if (!values.isDonation && !hasFixedConversion(values.unit)) {
    if (!required(values.kgPerUnit)) errors.kgPerUnit = `Enter how many kg 1 ${values.unit} is.`;
    else if (toPositiveNumber(values.kgPerUnit) === null) errors.kgPerUnit = `Weight per ${values.unit} must be greater than 0.`;
  }
  if (!values.isDonation && !errors.unit && !errors.kgPerUnit) {
    const kgPerUnit = resolvableKgPerUnit(values.unit, values.kgPerUnit);
    if (!errors.costPrice) {
      const costMessage = implausiblePerKgMessage('Your cost', values.costPrice, kgPerUnit);
      if (costMessage) errors.costPrice = costMessage;
    }
    if (!errors.price) {
      const priceMessage = implausiblePerKgMessage('This price', values.price, kgPerUnit);
      if (priceMessage) errors.price = priceMessage;
    }
    if (values.wholesaleEnabled && values.sellingType === 'retail' && !errors.wholesalePrice) {
      const message = implausiblePerKgMessage('Wholesale price', values.wholesalePrice, kgPerUnit);
      if (message) errors.wholesalePrice = message;
    }
  }
  if (!values.isDonation && required(values.discountPercent)) {
    const discountPercent = Number(values.discountPercent);
    if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent >= 100) {
      errors.discountPercent = 'Enter a discount between 0 and 99.99%.';
    } else if (!errors.price) {
      const discountedPrice = Number((Number(values.price) * (1 - discountPercent / 100)).toFixed(2));
      if (!(discountedPrice > 0)) {
        errors.discountPercent = 'Discount cannot reduce the selling price to ₱0.';
      }
    }
  }
  if (!required(values.quantity)) errors.quantity = 'Enter the quantity available.';
  else if (quantity === null) errors.quantity = 'Quantity must be greater than 0.';
  if (values.isDonation) {
    if (!required(values.expirationDate)) errors.expirationDate = 'Choose an expiration date for this donation.';
    if (!required(values.expirationTime)) errors.expirationTime = 'Choose an expiration time for this donation.';
    if (!errors.expirationDate && !errors.expirationTime) {
      const expiration = new Date(`${values.expirationDate}T${values.expirationTime}:00+08:00`);
      if (Number.isNaN(expiration.getTime()) || expiration <= new Date()) {
        errors.expirationDate = 'Donation expiration must be a future date and time in the Philippines.';
      }
    }
  } else if (required(values.expirationDate)) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (new Date(values.expirationDate) < today) errors.expirationDate = 'Expiration date cannot be in the past.';
  }
  if (!required(values.location)) errors.location = 'Enter the product location.';
  const hasPhoto = required(values.image)
    || (Array.isArray(values.imageUrls) && values.imageUrls.some((url) => required(url)));
  if (!hasPhoto) errors.image = 'Add a product photo before listing.';
  return errors;
}

export function validateCheckoutForm(values, product, currentUser) {
  const errors = {};
  const quantity = toPositiveNumber(values.quantity);

  if (quantity === null) errors.quantity = 'Enter a positive request quantity.';
  else if (Number(quantity.toFixed(2)) !== quantity) errors.quantity = 'Use no more than two decimal places for the quantity.';
  else if (product && quantity > Number(product.quantity)) {
    errors.quantity = `Only ${product.quantity} ${product.unit} remaining. Please update your order quantity.`;
  } else if (product?.sellingType === 'wholesale' && product.moq && quantity < Number(product.moq)) {
    errors.quantity = `This is a wholesale listing — minimum order is ${product.moq} ${product.unit}.`;
  }

  if (!required(values.paymentMethod)) errors.paymentMethod = 'Choose a payment method.';
  if (product?.sellingType === 'wholesale') {
    if (!required(values.deliveryAddress)) errors.deliveryAddress = 'Enter your delivery address.';
  } else if (!required(values.deliveryMethod)) {
    errors.deliveryMethod = 'Choose a delivery method.';
  } else if (values.deliveryMethod === 'courier' && !required(values.deliveryAddress)) {
    errors.deliveryAddress = 'Enter your delivery address for Lalamove delivery.';
  }
  if (product && currentUser && product.farmerId === currentUser.id) {
    errors.form = 'You cannot request your own product.';
  }

  return errors;
}

export function validateProfileForm(values, role) {
  const errors = {};
  if (!required(values.name)) errors.name = 'Enter your full name.';
  if (!required(values.municipality)) errors.municipality = 'Choose your location.';
  if (!required(values.address)) errors.address = 'Enter your complete address.';
  if (!isValidZipCode(values.zipCode, values.municipality)) errors.zipCode = 'Enter a valid zip code for the selected location.';
  if (role === 'farmer' || role === 'buyer' || role === 'stakeholder') {
    if (!required(values.contactNumber)) errors.contactNumber = 'Enter a contact number.';
  }
  if (role === 'farmer') {
    if (!required(values.birthday)) errors.birthday = 'Enter your birthday.';
    if (!required(values.farmName)) errors.farmName = 'Enter your farm name.';
  }
  if (role === 'stakeholder') {
    if (!required(values.organizationName)) errors.organizationName = 'Enter your organization name.';
    if (!required(values.organizationType)) errors.organizationType = 'Choose an organization type.';
    else if (values.organizationType === 'Other' && !required(values.organizationTypeOther)) {
      errors.organizationType = 'Enter your organization type.';
    }
    if (!required(values.contactPerson)) errors.contactPerson = 'Enter a contact person.';
  }
  return errors;
}




export function normalizeGcashReference(value) {
  return String(value ?? '').replace(/\D/g, '');
}






export const GCASH_REFERENCE_MIN_DIGITS = 12;
export const GCASH_REFERENCE_MAX_DIGITS = 13;

export function isValidGcashReference(value) {
  const digits = normalizeGcashReference(value);
  return digits.length >= GCASH_REFERENCE_MIN_DIGITS && digits.length <= GCASH_REFERENCE_MAX_DIGITS;
}





const NAME_ALLOWED_PATTERN = /^[\p{L} .'-]+$/u;

export function isValidPersonName(value) {
  const trimmed = String(value ?? '').trim();

  return NAME_ALLOWED_PATTERN.test(trimmed) && (trimmed.match(/\p{L}/gu) || []).length >= 2;
}



export function filterGcashReferenceInput(value) {
  return String(value ?? '').replace(/[^\d ]/g, '');
}

export function filterPersonNameInput(value) {
  return String(value ?? '').replace(/[^\p{L} .'-]/gu, '');
}

export function validateGcashForm(values) {
  const errors = {};
  if (!required(values.gcashAccountName)) errors.gcashAccountName = 'Enter the name on your GCash account.';
  if (!required(values.gcashNumber)) errors.gcashNumber = 'Enter your GCash mobile number.';
  return errors;
}

export function validatePasswordForm(values) {
  const errors = {};
  if (!required(values.currentPassword)) errors.currentPassword = 'Enter your current password.';
  if (!required(values.newPassword)) errors.newPassword = 'Enter a new password.';
  if (!required(values.confirmPassword)) errors.confirmPassword = 'Confirm your new password.';
  else if (values.newPassword !== values.confirmPassword) errors.confirmPassword = 'Passwords do not match.';
  return errors;
}

export function hasErrors(errors) {



  return Object.values(errors).some(Boolean);
}

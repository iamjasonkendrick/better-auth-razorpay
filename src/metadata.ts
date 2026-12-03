/**
 * Razorpay uses `notes` (key-value pairs, max 15) instead of Stripe's `metadata`.
 */
type RazorpayNotes = Record<string, string>;

/**
 * Internal notes fields for Razorpay Customer.
 */
type CustomerInternalNotes =
  | { customerType: "user"; userId: string }
  | { customerType: "organization"; organizationId: string };

/**
 * Internal notes fields for Razorpay Subscription.
 */
type SubscriptionInternalNotes = {
  userId: string;
  subscriptionId: string;
  referenceId: string;
};

function mergeNotes(
  internalFields: RazorpayNotes,
  ...userNotes: (RazorpayNotes | undefined)[]
): RazorpayNotes {
  return Object.assign({}, ...userNotes.filter(Boolean), internalFields);
}

/**
 * Customer notes - set internal fields and extract typed fields.
 */
export const customerNotes = {
  /**
   * Internal notes keys for type-safe access.
   */
  keys: {
    userId: "userId",
    organizationId: "organizationId",
    customerType: "customerType",
  } as const,

  /**
   * Create notes with internal fields that cannot be overridden by user notes.
   * Internal fields always take precedence over user-provided notes.
   */
  set(
    internalFields: CustomerInternalNotes,
    ...userNotes: (RazorpayNotes | undefined)[]
  ): RazorpayNotes {
    return mergeNotes(internalFields, ...userNotes);
  },

  /**
   * Extract internal fields from Razorpay notes.
   * Provides type-safe access to internal notes keys.
   */
  get(notes: RazorpayNotes | string[] | null | undefined) {
    if (!notes || Array.isArray(notes)) {
      return {
        userId: undefined,
        organizationId: undefined,
        customerType: undefined as
          | CustomerInternalNotes["customerType"]
          | undefined,
      };
    }
    return {
      userId: notes.userId,
      organizationId: notes.organizationId,
      customerType: notes.customerType as
        | CustomerInternalNotes["customerType"]
        | undefined,
    };
  },
};

/**
 * Order / one-time payment notes — ownership binding for checkout.
 */
export const orderNotes = {
  keys: {
    userId: "userId",
    referenceId: "referenceId",
  } as const,

  set(
    internalFields: { userId: string; referenceId?: string },
    ...userNotes: (RazorpayNotes | undefined)[]
  ): RazorpayNotes {
    const internal: RazorpayNotes = { userId: internalFields.userId };
    if (internalFields.referenceId) {
      internal.referenceId = internalFields.referenceId;
    }
    return mergeNotes(internal, ...userNotes);
  },

  get(notes: RazorpayNotes | Record<string, string | number | null> | string[] | null | undefined) {
    if (!notes || Array.isArray(notes)) {
      return { userId: undefined as string | undefined, referenceId: undefined as string | undefined };
    }
    const userId = notes.userId;
    const referenceId = notes.referenceId;
    return {
      userId: userId === undefined || userId === null ? undefined : String(userId),
      referenceId:
        referenceId === undefined || referenceId === null
          ? undefined
          : String(referenceId),
    };
  },
};

/**
 * Subscription notes - set internal fields and extract typed fields.
 */
export const subscriptionNotes = {
  /**
   * Internal notes keys for type-safe access.
   */
  keys: {
    userId: "userId",
    subscriptionId: "subscriptionId",
    referenceId: "referenceId",
  } as const,

  /**
   * Create notes with internal fields that cannot be overridden by user notes.
   * Uses `defu` which prioritizes the first argument.
   */
  set(
    internalFields: SubscriptionInternalNotes,
    ...userNotes: (RazorpayNotes | undefined)[]
  ): RazorpayNotes {
    return mergeNotes(internalFields, ...userNotes);
  },

  /**
   * Extract internal fields from Razorpay notes.
   * Provides type-safe access to internal notes keys.
   */
  get(notes: RazorpayNotes | string[] | null | undefined) {
    if (!notes || Array.isArray(notes)) {
      return {
        userId: undefined,
        subscriptionId: undefined,
        referenceId: undefined,
      };
    }
    return {
      userId: notes.userId,
      subscriptionId: notes.subscriptionId,
      referenceId: notes.referenceId,
    };
  },
};

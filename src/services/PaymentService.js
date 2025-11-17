const { throwAppError } = require('@app-core/errors');

// Configuration Constants
const SUPPORTED_CURRENCIES = ['NGN', 'USD', 'GBP', 'GHS'];
const KEYWORDS_DEBIT = ['DEBIT', 'FROM ACCOUNT', 'FOR CREDIT TO ACCOUNT'];
const KEYWORDS_CREDIT = ['CREDIT', 'TO ACCOUNT', 'FOR DEBIT FROM ACCOUNT'];

// 1. PARSING LOGIC
/**
 * Extracts the optional date using native string methods.
 * @param {Array<string>} parts - Instruction split by spaces.
 * @returns {string|null} YYYY-MM-DD date string or null.
 */
function extractOptionalDate(parts) {
  const onIndex = parts.map((p) => p.toUpperCase()).indexOf('ON');
  if (onIndex === -1 || onIndex + 1 >= parts.length) {
    return null; // Date not present
  }

  const dateStr = parts[onIndex + 1];

  // DT01: Structure check for YYYY-MM-DD
  const dateParts = dateStr.split('-');
  if (
    dateParts.length !== 3 ||
    dateParts[0].length !== 4 ||
    dateParts[1].length !== 2 ||
    dateParts[2].length !== 2
  ) {
    // Return an error object instead of throwing, to be handled by the caller.
    return {
      code: 'DT01',
      reason: 'Invalid date format. Must be YYYY-MM-DD',
    };
  }

  // Return the valid date string if checks pass.
  // The function now returns an object to signal success or failure.
  return dateStr;
}

/**
 * Parses the instruction string into structured data and checks fundamental syntax.
 * @param {string} instruction
 * @returns {Object} Parsed data or malformed error object.
 */
function parseInstruction(instruction) {
  const originalParts = instruction
    .trim()
    .split(' ')
    .filter((p) => p !== ''); // For case-sensitive keyword matching

  const upperCaseParts = originalParts.map((p) => p.toUpperCase()); // For case-insensitive keyword matching.

  let keywords;
  let type;
  let isDebitFormat = false;

  // 1. Determine instruction type and keywords
  if (upperCaseParts[0] === 'DEBIT') {
    keywords = KEYWORDS_DEBIT;
    type = 'DEBIT';
    isDebitFormat = true;
  } else if (upperCaseParts[0] === 'CREDIT') {
    keywords = KEYWORDS_CREDIT;
    type = 'CREDIT';
  } else {
    // SY03: Malformed instruction
    return {
      isMalformed: true,
      code: 'SY03',
      reason: 'Malformed instruction: Must start with DEBIT or CREDIT.',
    };
  }

  const cleanInstruction = upperCaseParts.join(' ');

  // 2. Check for keyword presence and order (SY01, SY02)
  const keywordIndices = keywords.map((keyword) => cleanInstruction.indexOf(keyword));

  // Check if any keyword is missing (SY01)
  const missingKeywordIndex = keywordIndices.indexOf(-1); // Index of the missing keyword from keywordIndices
  if (missingKeywordIndex !== -1) {
    return {
      isMalformed: true,
      code: 'SY01',
      reason: `Missing required keyword: ${keywords[missingKeywordIndex]}.`,
    };
  }

  // Check if keywords are in the correct order (SY02)
  for (let i = 0; i < keywordIndices.length - 1; i++) {
    if (keywordIndices[i] > keywordIndices[i + 1]) {
      return {
        isMalformed: true,
        code: 'SY02',
        reason: 'Invalid keyword order.',
      };
    }
  }

  // 3. Extract Amount and Currency (always the 2nd and 3rd words in the array)
  const amountStr = originalParts[1];
  const currencyRaw = originalParts[2];

  const amount = parseInt(amountStr, 10);
  const currency = currencyRaw ? currencyRaw.toUpperCase() : null;

  // AM01: Amount must be positive integer (no decimals, no negatives)
  if (Number.isNaN(amount) || amount <= 0 || String(amount) !== amountStr) {
    return {
      isMalformed: true,
      code: 'AM01',
      reason: 'Amount must be a positive integer.',
    };
  }

  // 4. Extract Account IDs
  let debitAccountID;
  let creditAccountID;

  // Find the positions of ACCOUNT keywords
  const accountIndices = upperCaseParts
    .map((p, i) => (p === 'ACCOUNT' ? i + 1 : -1))
    .filter((i) => i !== -1);

  if (accountIndices.length < 2) {
    return {
      isMalformed: true,
      code: 'SY03',
      reason: 'Malformed instruction: Missing account IDs.',
    };
  }

  if (isDebitFormat) {
    // DEBIT: FROM ACCOUNT [debit] ... TO ACCOUNT [credit]
    debitAccountID = originalParts[accountIndices[0]];
    creditAccountID = originalParts[accountIndices[1]];
  } else {
    // CREDIT: TO ACCOUNT [credit] ... FROM ACCOUNT [debit]
    creditAccountID = originalParts[accountIndices[0]];
    debitAccountID = originalParts[accountIndices[1]];
  }

  const executeBy = extractOptionalDate(originalParts);

  // Check if extractOptionalDate returned an error
  if (executeBy && executeBy.code === 'DT01') {
    return {
      isMalformed: true,
      code: executeBy.code,
      reason: executeBy.reason,
    };
  }

  return {
    type,
    amount,
    currency,
    debitAccountID,
    creditAccountID,
    executeBy,
    isMalformed: false,
    // rawInstruction: instruction,
  };
}

// 2. ACCOUNT MAPPING AND VALIDATION
/**
 * Maps account IDs to objects and performs initial validation checks.
 */
function mapAccounts(accounts, parsedData) {
  const { debitAccountID, creditAccountID } = parsedData;

  // Create a map for quick lookup and to check account
  // NOTE: Intentionally mutating the accumulator in reduce() for performance.
  // This avoids recreating the object on each iteration. The mutation is scoped
  // to the reduce operation and does not affect external state.
  const accountMap = accounts.reduce((accumulator, account) => {
    // eslint-disable-next-line no-param-reassign
    accumulator[account.id] = { ...account, balance_before: account.balance };
    return accumulator;
  }, {});

  const debitAccount = accountMap[debitAccountID];
  const creditAccount = accountMap[creditAccountID];

  // AC03: Account not found
  if (!debitAccount) {
    throwAppError(`Debit account '${debitAccountID}' not found.`, 'AC03');
  }
  if (!creditAccount) {
    throwAppError(`Credit account '${creditAccountID}' not found.`, 'AC03');
  }

  // AC02: Debit and credit accounts must differ
  if (debitAccountID === creditAccountID) {
    throwAppError('Debit and credit accounts cannot be the same.', 'AC02');
  }

  // AC04: Account ID format (letters, numbers, hyphens (-), periods (.), and @)
  const allowedChars = new Set('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-.@');

  const checkInvalidChars = (id) => id.split('').some((char) => !allowedChars.has(char));

  if (checkInvalidChars(debitAccountID) || checkInvalidChars(creditAccountID)) {
    throwAppError('Invalid account ID format. Contains unsupported characters.', 'AC04');
  }

  // CU01: Currencies must match between accounts
  if (debitAccount.currency.toUpperCase() !== creditAccount.currency.toUpperCase()) {
    throwAppError(
      `Account currency mismatch: Debit account is ${debitAccount.currency.toUpperCase()}, Credit account is ${creditAccount.currency.toUpperCase()}.`,
      'CU01'
    );
  }

  return { debitAccount, creditAccount, accountMap };
}

/**
 * Performs final business rule validation (sufficient funds, supported currency).
 */
function validateBusinessRules(parsedData, debitAccount, creditAccount) {
  const { amount, currency } = parsedData;

  // AC01: Sufficient funds required
  if (debitAccount.balance < amount) {
    throwAppError(
      `Insufficient funds in account ${debitAccount.id}. Has ${debitAccount.balance} ${debitAccount.currency}, needs ${amount} ${currency}.`,
      'AC01'
    );
  }

  // CU01 (Extended): Instruction currency must match account currency
  if (debitAccount.currency.toUpperCase() !== currency) {
    throwAppError(
      `Instruction currency ${currency} does not match account currency ${debitAccount.currency.toUpperCase()}.`,
      'CU01'
    );
  }

  // CU02: Only NGN, USD, GBP, GHS supported
  if (SUPPORTED_CURRENCIES.indexOf(currency) === -1) {
    throwAppError(
      `Unsupported currency: ${currency}. Only NGN, USD, GBP, and GHS are supported.`,
      'CU02'
    );
  }
}

// 3. EXECUTION LOGIC
/**
 * Determines if transaction is immediate or pending, and updates balances if immediate.
 */
function executeLogic(parsedData, debitAccount, creditAccount) {
  const { amount, executeBy } = parsedData;
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD format for comparison

  let status;
  let statusCode;
  let statusReason;
  let finalDebitBalance = debitAccount.balance;
  let finalCreditBalance = creditAccount.balance;

  if (executeBy && executeBy > today) {
    // Future Execution (Pending)
    status = 'pending';
    statusCode = 'AP02';
    statusReason = 'Transaction scheduled for future execution.';
  } else {
    // Immediate Execution (Successful)
    finalDebitBalance = debitAccount.balance - amount;
    finalCreditBalance = creditAccount.balance + amount;

    status = 'successful';
    statusCode = 'AP00';
    statusReason = 'Transaction executed successfully.';
  }

  return {
    status,
    statusCode,
    statusReason,
    finalDebitBalance,
    finalCreditBalance,
  };
}

// 4. RESPONSE FORMATTING
/**
 * Formats the final response.
 */
function formatResponse(result, originalAccounts, accountMap, parsedData) {
  const { status, statusCode, statusReason, finalDebitBalance, finalCreditBalance } = result;
  const { type, amount, currency, debitAccountID, creditAccountID, executeBy } = parsedData;

  // Create the final state objects for the two accounts
  const finalDebitAccount = {
    id: debitAccountID,
    balance: finalDebitBalance,
    balance_before: accountMap[debitAccountID].balance_before,
    currency: accountMap[debitAccountID].currency.toUpperCase(),
  };
  const finalCreditAccount = {
    id: creditAccountID,
    balance: finalCreditBalance,
    balance_before: accountMap[creditAccountID].balance_before,
    currency: accountMap[creditAccountID].currency.toUpperCase(),
  };

  // Filter and map the original accounts array to maintain order
  const responseAccounts = originalAccounts
    .filter((acc) => acc.id === debitAccountID || acc.id === creditAccountID)
    .map((acc) => (acc.id === debitAccountID ? finalDebitAccount : finalCreditAccount));

  return {
    type: type.toUpperCase(),
    amount,
    currency: currency.toUpperCase(),
    debit_account: debitAccountID,
    credit_account: creditAccountID,
    execute_by: executeBy,
    status,
    status_reason: statusReason,
    status_code: statusCode,
    accounts: responseAccounts,
  };
}

/**
 * Formats a failed response, ensuring all required fields are present.
 */
function formatFailedResponse(error, originalAccounts, parsedData = {}) {
  const {
    type = null,
    amount = null,
    currency = null,
    debitAccountID = null,
    creditAccountID = null,
    executeBy = null,
  } = parsedData;

  // For failed transactions, balances remain unchanged.
  const responseAccounts = (originalAccounts || [])
    .filter((acc) => acc.id === debitAccountID || acc.id === creditAccountID)
    .map((acc) => ({
      id: acc.id,
      balance: acc.balance,
      balance_before: acc.balance,
      currency: acc.currency.toUpperCase(),
    }));

  return {
    type: type ? type.toUpperCase() : null,
    amount,
    currency: currency ? currency.toUpperCase() : null,
    debit_account: debitAccountID,
    credit_account: creditAccountID,
    execute_by: executeBy,
    status: 'failed',
    status_reason: error.message,
    status_code: error.errorCode,
    accounts: debitAccountID && creditAccountID ? responseAccounts : [],
  };
}

/**
 * Orchestrates the payment instruction processing: Parsing, Validation, and Execution.
 * @param {Array<Object>} accounts - Array of account objects from the request body.
 * @param {string} instruction - The raw transaction instruction string.
 * @returns {Object} The final transaction result object.
 */
exports.executeTransaction = (accounts, instruction) => {
  try {
    // Phase 1: Parsing
    const parsedData = parseInstruction(instruction);
    if (parsedData.isMalformed) {
      // For completely unparseable instructions, throw immediately.
      throwAppError(parsedData.reason, parsedData.code);
    }

    // Phase 2: Account Mapping and Validation
    // mapAccounts throws for AC03, AC04, AC02, CU01
    const { debitAccount, creditAccount, accountMap } = mapAccounts(accounts, parsedData);

    // Run remaining business rules validation (AC01, CU02)
    validateBusinessRules(parsedData, debitAccount, creditAccount);

    // Phase 3: Execution
    const result = executeLogic(parsedData, debitAccount, creditAccount);

    // Phase 4: Response Formatting for Success/Pending
    return formatResponse(result, accounts, accountMap, parsedData);
  } catch (error) {
    // Catch any validation error and format the failed response
    const parsedDataOnError = parseInstruction(instruction); // Reparse to get partial data
    return formatFailedResponse(error, accounts, parsedDataOnError);
  }
};

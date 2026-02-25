import * as utils from './utils';
import { calculateExpenseReport } from './calculations';

const toCurrency = (value: number): string => {
    return `$${value.toFixed(2)}`;
};

const toFieldId = (value: string): string => {
    const normalizedValue = value
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');

    return `contribution-${normalizedValue || 'field'}`;
};

const parseContributionAmountsFromURL = (): Record<string, string> | null => {
    const urlParams = new URLSearchParams(window.location.search);
    const encodedContributionAmounts = urlParams.get('contributions');
    if (!encodedContributionAmounts) {
        return null;
    }

    try {
        const decodedContributionAmounts = JSON.parse(utils.base64URLDecode(encodedContributionAmounts)) as Record<
            string,
            unknown
        >;
        const hasInvalidShape = [
            typeof decodedContributionAmounts !== 'object',
            decodedContributionAmounts === null,
            Array.isArray(decodedContributionAmounts),
        ].some((isInvalid) => isInvalid);
        if (hasInvalidShape) {
            return null;
        }

        return Object.entries(decodedContributionAmounts).reduce(
            (sanitizedValues, [contributionName, contributionValue]) => {
                if (typeof contributionValue === 'string') {
                    sanitizedValues[contributionName] = contributionValue;
                } else if (typeof contributionValue === 'number') {
                    sanitizedValues[contributionName] = String(contributionValue);
                }

                return sanitizedValues;
            },
            {} as Record<string, string>,
        );
    } catch {
        return null;
    }
};

export const generateExpenseReport = (liveExpenseReport: ExpenseReport) => {
    const reportContainer = document.getElementById('expense-report');
    if (!reportContainer) {
        return;
    }

    reportContainer.innerHTML = '';

    const reportTotalAmount = Object.values(liveExpenseReport).reduce((total, expenseRecord) => {
        return total + expenseRecord.total;
    }, 0);

    const reportTotal = document.createElement('div');
    reportTotal.id = 'report-total';

    const reportTotalLabel = document.createElement('span');
    reportTotalLabel.className = 'report-total-label';
    reportTotalLabel.textContent = 'Total Due This Month';

    const reportTotalValue = document.createElement('span');
    reportTotalValue.className = 'report-total-value';
    reportTotalValue.textContent = toCurrency(reportTotalAmount);

    reportTotal.append(reportTotalLabel, reportTotalValue);
    reportContainer.appendChild(reportTotal);

    const breakdownTitle = document.createElement('h2');
    breakdownTitle.className = 'section-title';
    breakdownTitle.textContent = 'Breakdown';
    reportContainer.appendChild(breakdownTitle);

    Object.entries(liveExpenseReport).forEach(([contributor, expenseRecord]) => {
        const contributorContainer = document.createElement('section');
        contributorContainer.className = 'contributor-container';

        const contributorHeader = document.createElement('div');
        contributorHeader.className = 'contributor-header';

        const contributorTitle = document.createElement('h3');
        contributorTitle.className = 'contributor-title';
        contributorTitle.textContent = contributor;
        contributorHeader.appendChild(contributorTitle);

        const total = document.createElement('div');
        total.className = 'total';
        total.textContent = `Total: ${toCurrency(expenseRecord.total)}`;
        contributorHeader.appendChild(total);

        contributorContainer.appendChild(contributorHeader);

        const nonZeroExpenses = expenseRecord.expenses.filter((expense) => expense.amount > 0);

        if (nonZeroExpenses.length === 0) {
            const emptyState = document.createElement('p');
            emptyState.className = 'empty-state';
            emptyState.textContent = 'No payment required for this person.';
            contributorContainer.appendChild(emptyState);
        } else {
            nonZeroExpenses.forEach((expense) => {
                const expenseItem = document.createElement('article');
                expenseItem.className = 'expense-item';

                const expenseTopline = document.createElement('div');
                expenseTopline.className = 'expense-topline';

                const payeeGroup = document.createElement('div');
                payeeGroup.className = 'payee-group';

                const payeeLabel = document.createElement('span');
                payeeLabel.className = 'payee-label';
                payeeLabel.textContent = 'Pay to';
                payeeGroup.appendChild(payeeLabel);

                const payee = document.createElement('span');
                payee.className = 'highlight';
                payee.textContent = expense.payee;
                payeeGroup.appendChild(payee);

                const amount = document.createElement('div');
                amount.className = 'expense-amount';
                amount.textContent = toCurrency(expense.amount);

                expenseTopline.append(payeeGroup, amount);
                expenseItem.appendChild(expenseTopline);

                const itemListLabel = document.createElement('div');
                itemListLabel.className = 'expense-items-label';
                itemListLabel.textContent = 'For';
                expenseItem.appendChild(itemListLabel);

                const itemList = document.createElement('ul');
                itemList.className = 'expense-items';

                const uniqueItems = [...new Set(expense.items)];
                uniqueItems.forEach((item) => {
                    const listItem = document.createElement('li');
                    listItem.textContent = item;
                    itemList.appendChild(listItem);
                });

                expenseItem.appendChild(itemList);
                contributorContainer.appendChild(expenseItem);
            });
        }

        reportContainer.appendChild(contributorContainer);
    });
};

const loadFormFromURL = (config: ExpenseConfiguration) => {
    const decodedContributionAmounts = parseContributionAmountsFromURL();
    if (!decodedContributionAmounts) {
        return;
    }

    const form = document.getElementById('contribution-form');
    if (!form) {
        return;
    }

    const formData = new FormData(form as HTMLFormElement);
    const liveContributionAmounts = Object.fromEntries(formData.entries()) as Record<string, string>;
    const updatedContributionAmounts = {
        ...liveContributionAmounts,
        ...decodedContributionAmounts,
    };

    Object.entries(updatedContributionAmounts).forEach(([name, value]) => {
        const input = document.querySelector(`input[name="${name}"]`) as HTMLInputElement | undefined;
        if (input) {
            input.value = value as string;
        }
    });

    const liveExpenseReport = calculateExpenseReport(updatedContributionAmounts, config);
    generateExpenseReport(liveExpenseReport);
};

export const generateUI = (config: ExpenseConfiguration) => {
    const container = document.getElementById('root');
    if (!container) {
        return;
    }

    const { contributions } = config;

    const form = document.createElement('form');
    form.id = 'contribution-form';
    form.setAttribute('aria-label', 'Monthly expense inputs');

    const reportContainer = document.createElement('div');
    reportContainer.id = 'expense-report';

    contributions.forEach((contribution) => {
        const contributionGroup = document.createElement('div');
        contributionGroup.classList.add('contribution-group');

        const contributionLabel = document.createElement('label');
        contributionLabel.className = 'contribution-label';
        contributionLabel.textContent = contribution.name;
        const fieldId = toFieldId(contribution.name);
        contributionLabel.setAttribute('for', fieldId);

        const inputWrapper = document.createElement('div');
        inputWrapper.className = 'currency-input-wrapper';

        const currencySymbol = document.createElement('span');
        currencySymbol.className = 'currency-symbol';
        currencySymbol.textContent = '$';

        const contributionInput = document.createElement('input');

        contributionInput.type = 'number';
        contributionInput.id = fieldId;
        contributionInput.name = contribution.name;
        contributionInput.setAttribute('min', '0');
        contributionInput.setAttribute('step', '0.01');
        contributionInput.placeholder = '0.00';
        contributionInput.inputMode = 'decimal';
        contributionInput.setAttribute('aria-label', `${contribution.name} amount`);

        inputWrapper.append(currencySymbol, contributionInput);
        contributionGroup.append(contributionLabel, inputWrapper);

        contributionInput.addEventListener('input', (event) => {
            event.preventDefault();

            const formData = new FormData(form);
            const liveContributionAmounts = Object.fromEntries(formData.entries()) as Record<string, string>;

            const encodedContributionAmounts = utils.base64URLEncode(JSON.stringify(liveContributionAmounts));
            window.history.replaceState({}, '', `?contributions=${encodedContributionAmounts}`);

            const liveExpenseReport = calculateExpenseReport(liveContributionAmounts, config);
            generateExpenseReport(liveExpenseReport);
        });

        form.appendChild(contributionGroup);
    });

    container.appendChild(form);
    container.appendChild(reportContainer);

    generateExpenseReport(calculateExpenseReport({}, config));
    loadFormFromURL(config);
};

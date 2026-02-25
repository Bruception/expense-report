const MAX_PERCENTAGE = 100;
const PERCENT_EPSILON = 1e-9;
const validatedConfigurations = new WeakSet<ExpenseConfiguration>();

type ContributionInCents = {
    name: string;
    amountCents: number;
};

type ItemizedExpenseRecordInCents = {
    payee: string;
    amountCents: number;
    items: string[];
};

type ExpenseRecordSummaryInCents = {
    expenses: ItemizedExpenseRecordInCents[];
    totalCents: number;
};

type PercentageAllocation = {
    index: number;
    flooredAmountCents: number;
    fractionalAmount: number;
};

const isPercentageExpense = (expense: Expense): expense is PercentageExpense => {
    return (expense as PercentageExpense).percentage !== undefined;
};

const isFixedExpense = (expense: Expense): expense is FixedExpense => {
    return (expense as FixedExpense).amount !== undefined;
};

const toCents = (amount: number): number => {
    return Math.round(amount * 100);
};

const fromCents = (amountInCents: number): number => {
    return amountInCents / 100;
};

const parseContributionAmount = (amount: string | undefined): number => {
    if (!amount) {
        return 0;
    }

    const parsedAmount = Number.parseFloat(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
        return 0;
    }

    return parsedAmount;
};

const collectDuplicateValues = (values: string[]): string[] => {
    const seenValues = new Set<string>();
    const duplicateValues = new Set<string>();

    values.forEach((value) => {
        if (seenValues.has(value)) {
            duplicateValues.add(value);
        }

        seenValues.add(value);
    });

    return [...duplicateValues];
};

const assertValidConfiguration = (configuration: ExpenseConfiguration): void => {
    if (validatedConfigurations.has(configuration)) {
        return;
    }

    const errors: string[] = [];
    const contributionNames = configuration.contributions.map((contribution) => contribution.name);
    const contributorNames = configuration.contributors.map((contributor) => contributor.name);
    const knownContributionNames = new Set(contributionNames);
    const knownContributorNames = new Set(contributorNames);

    collectDuplicateValues(contributionNames).forEach((name) => {
        errors.push(`Contribution "${name}" is declared more than once.`);
    });

    collectDuplicateValues(contributorNames).forEach((name) => {
        errors.push(`Contributor "${name}" is declared more than once.`);
    });

    const contributionUsage = new Map<string, number>();
    contributionNames.forEach((contributionName) => {
        contributionUsage.set(contributionName, 0);
    });

    configuration.expenseRecord.forEach((expenseRecord, expenseRecordIndex) => {
        const recordLabel = `Expense record #${expenseRecordIndex + 1}`;
        if (!expenseRecord.payee.trim()) {
            errors.push(`${recordLabel} has an empty default payee.`);
        }

        if (expenseRecord.expenses.length === 0) {
            errors.push(`${recordLabel} has no expense splits.`);
        }

        const recordContributionNames = new Set<string>();
        expenseRecord.contributions.forEach((contributionName) => {
            if (!knownContributionNames.has(contributionName)) {
                errors.push(`${recordLabel} references unknown contribution "${contributionName}".`);
                return;
            }

            if (recordContributionNames.has(contributionName)) {
                errors.push(`${recordLabel} references contribution "${contributionName}" more than once.`);
                return;
            }

            recordContributionNames.add(contributionName);

            const usageCount = contributionUsage.get(contributionName) ?? 0;
            contributionUsage.set(contributionName, usageCount + 1);
        });

        let totalPercentage = 0;
        expenseRecord.expenses.forEach((expense, expenseIndex) => {
            const expenseLabel = `${recordLabel}, expense #${expenseIndex + 1}`;
            if (!knownContributorNames.has(expense.payer)) {
                errors.push(`${expenseLabel} uses unknown payer "${expense.payer}".`);
            }

            const payee = expense.payee ?? expenseRecord.payee;
            if (!payee.trim()) {
                errors.push(`${expenseLabel} resolves to an empty payee.`);
            }

            if (isFixedExpense(expense)) {
                if (!Number.isFinite(expense.amount) || expense.amount < 0) {
                    errors.push(`${expenseLabel} has invalid fixed amount "${expense.amount}".`);
                }
                return;
            }

            if (isPercentageExpense(expense)) {
                if (!Number.isFinite(expense.percentage) || expense.percentage < 0) {
                    errors.push(`${expenseLabel} has invalid percentage "${expense.percentage}".`);
                    return;
                }

                totalPercentage += expense.percentage;
            }
        });

        if (totalPercentage > MAX_PERCENTAGE + PERCENT_EPSILON) {
            errors.push(`${recordLabel} percentages total ${totalPercentage}, which exceeds ${MAX_PERCENTAGE}.`);
        }
    });

    contributionUsage.forEach((usageCount, contributionName) => {
        if (usageCount === 0) {
            errors.push(`Contribution "${contributionName}" is never used in expense records.`);
            return;
        }

        if (usageCount > 1) {
            errors.push(`Contribution "${contributionName}" is used in ${usageCount} expense records.`);
        }
    });

    if (errors.length > 0) {
        throw new Error(`Invalid expense configuration:\n${errors.map((error) => `- ${error}`).join('\n')}`);
    }

    validatedConfigurations.add(configuration);
};

const calculatePercentageAllocationsInCents = (
    expenses: PercentageExpense[],
    percentageBaseCents: number,
): number[] => {
    if (expenses.length === 0 || percentageBaseCents <= 0) {
        return expenses.map(() => 0);
    }

    const rawAllocations: PercentageAllocation[] = expenses.map((expense, index) => {
        const rawAmount = (expense.percentage / MAX_PERCENTAGE) * percentageBaseCents;
        const flooredAmountCents = Math.floor(rawAmount);

        return {
            index,
            flooredAmountCents,
            fractionalAmount: rawAmount - flooredAmountCents,
        };
    });

    const totalPercentage = expenses.reduce((total, expense) => total + expense.percentage, 0);
    const targetTotalInCents = Math.min(
        percentageBaseCents,
        Math.round((Math.min(MAX_PERCENTAGE, totalPercentage) / MAX_PERCENTAGE) * percentageBaseCents),
    );

    const totalAllocations = rawAllocations.reduce((total, allocation) => {
        return total + allocation.flooredAmountCents;
    }, 0);

    let centsToDistribute = targetTotalInCents - totalAllocations;

    const sortedAllocations = [...rawAllocations].sort((left, right) => {
        if (right.fractionalAmount !== left.fractionalAmount) {
            return right.fractionalAmount - left.fractionalAmount;
        }

        return left.index - right.index;
    });

    let index = 0;
    while (centsToDistribute > 0 && sortedAllocations.length > 0) {
        sortedAllocations[index].flooredAmountCents += 1;
        centsToDistribute -= 1;
        index = (index + 1) % sortedAllocations.length;
    }

    const allocationsByIndex = new Array<number>(expenses.length).fill(0);
    sortedAllocations.forEach((allocation) => {
        allocationsByIndex[allocation.index] = allocation.flooredAmountCents;
    });

    return allocationsByIndex;
};

const addExpenseInCents = (
    expenseReport: Record<string, ExpenseRecordSummaryInCents>,
    payer: string,
    payee: string,
    amountCents: number,
    items: string[],
): void => {
    const expenseSummary = expenseReport[payer];
    if (!expenseSummary) {
        return;
    }

    expenseSummary.expenses.push({
        payee,
        amountCents,
        items,
    });
    expenseSummary.totalCents += amountCents;
};

export const calculateExpenseReport = (
    liveContributions: Record<string, string>,
    configuration: ExpenseConfiguration,
): ExpenseReport => {
    assertValidConfiguration(configuration);

    const mappedContributions: ContributionInCents[] = configuration.contributions
        .map((contribution) => {
            const parsedAmount = parseContributionAmount(liveContributions[contribution.name]);

            return {
                name: contribution.name,
                amountCents: toCents(parsedAmount),
            };
        })
        .filter((contribution) => contribution.amountCents > 0);

    const contributionAmountLookup = new Map<string, number>();
    mappedContributions.forEach((contribution) => {
        contributionAmountLookup.set(contribution.name, contribution.amountCents);
    });

    const expenseReportInCents: Record<string, ExpenseRecordSummaryInCents> = {};
    configuration.contributors.forEach((contributor) => {
        expenseReportInCents[contributor.name] = {
            expenses: [],
            totalCents: 0,
        };
    });

    configuration.expenseRecord.forEach((expenseRecord) => {
        const totalFromContributionsCents = expenseRecord.contributions.reduce((total, contributionName) => {
            return total + (contributionAmountLookup.get(contributionName) ?? 0);
        }, 0);

        let remainingContributionCents = totalFromContributionsCents;
        const fixedExpenses = expenseRecord.expenses.filter(isFixedExpense);
        fixedExpenses.forEach((expense) => {
            const requestedAmountCents = Math.max(0, toCents(expense.amount));
            const amountInCents = Math.min(requestedAmountCents, remainingContributionCents);
            remainingContributionCents -= amountInCents;

            addExpenseInCents(
                expenseReportInCents,
                expense.payer,
                expense.payee ?? expenseRecord.payee,
                amountInCents,
                [...expenseRecord.contributions],
            );
        });

        const percentageExpenses = expenseRecord.expenses.filter(isPercentageExpense);
        const percentageAllocations = calculatePercentageAllocationsInCents(
            percentageExpenses,
            remainingContributionCents,
        );
        percentageExpenses.forEach((expense, expenseIndex) => {
            const amountInCents = Math.min(percentageAllocations[expenseIndex], remainingContributionCents);
            remainingContributionCents -= amountInCents;

            addExpenseInCents(
                expenseReportInCents,
                expense.payer,
                expense.payee ?? expenseRecord.payee,
                amountInCents,
                [...expenseRecord.contributions],
            );
        });
    });

    const expenseReport: ExpenseReport = {};
    Object.entries(expenseReportInCents).forEach(([contributor, expenseSummary]) => {
        const groupedExpenses: Record<string, ItemizedExpenseRecordInCents> = {};

        expenseSummary.expenses.forEach((expense) => {
            if (groupedExpenses[expense.payee]) {
                groupedExpenses[expense.payee].amountCents += expense.amountCents;
                groupedExpenses[expense.payee].items.push(...expense.items);
                return;
            }

            groupedExpenses[expense.payee] = {
                payee: expense.payee,
                amountCents: expense.amountCents,
                items: [...expense.items],
            };
        });

        expenseReport[contributor] = {
            expenses: Object.values(groupedExpenses).map((expense) => ({
                payee: expense.payee,
                amount: fromCents(expense.amountCents),
                items: expense.items,
            })),
            total: fromCents(expenseSummary.totalCents),
        };
    });

    return expenseReport;
};

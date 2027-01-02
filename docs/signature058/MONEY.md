# Денежный ввод 0.5.8

Контрольная точка приложения `26ec9db`. Статическая проверка §12.2 охватила 109 денежных параметров в 11 файлах форм. Для каждого найдено подключение к редактору в [MoneyInput.tsx](../../src/ui/MoneyInput.tsx). Суммы новых операций, расчёты и редактирование старых записей используют один формат. Интерактивные сценарии ниже проверяют отдельные пути. Полного прогона всех вариантов на физическом iPhone пока нет.

## Как повторить проверку

В корне проекта с установленными зависимостями выполните следующие команды.

```sh
node scripts/money-inventory.mjs --check
node scripts/money-inventory.mjs --list
node scripts/money-inventory.mjs --table
```

[Скрипт](../../scripts/money-inventory.mjs) читает TSX в `src` через синтаксический анализатор TypeScript. Сборка, профиль и сетевой доступ не нужны. Режим `--check` возвращает ненулевой код при изменении таблиц или нарушении известных правил выбора компонента. В `--list` выводится TSV с классом, файлом, строкой, формой, компонентом и параметром. Класс `money` соответствует денежной привязке, `review` охватывает нативный ввод и вспомогательные вызовы для ручной сверки. Команда `--table` печатает текущие таблицы без изменения файлов.

При расхождении проверьте назначение поля, ограничения точности и чтение значения при сохранении. Добавьте тест, при необходимости расширьте разбор новой обёртки, затем обновите блок между комментариями `money:start` и `money:end` и повторите проверку. Добавление неизвестного ключа в произвольный импорт, появление нового способа построения формы или смена смысла существующего параметра требуют проверки человеком. Скрипт не выполняет JavaScript приложения.

## Единица подсчёта

Учитывается пара из формы и привязки значения. Например, у двух разных форм есть параметр `raw`. В каждой форме он учитывается один раз. Платежи по индивидуальному графику, строки импорта и долги повторяют шаблон. Количество повторов, темы, валюты, новые и ранее сохранённые записи не умножают число полей. Для `Decisions.Field` назначение задаёт подпись. Каждый её денежный вариант входит в перечень.

Число вызовов компонентов в JSX отличается от числа привязок. Вспомогательные функции `cash`, `Field`, `CaptureAmount`, массив условий договора и редактор реквизитов Capture используют один компонент для нескольких значений. Нативные `input` и `textarea` подсчитаны отдельно, включая внутренний `input` редактора.

| Форма | Параметры и варианты |
|---|---|
| Финансы | `opening` обслуживает счёт, актив и начальный долг. `amount` меняет название для 12 видов операций, перечисленных ниже. В платеже основной долг отделён от процентов, комиссии и штрафа. `bookValue` относится к продаже. Отдельно проверены лимит снятия, карта, обязательный платёж, цель и лимит бюджета. |
| Погашение и цели | В `projection` задаются разовая и ежемесячная доплаты. В `GoalCheck` вводится свой взнос, в `Allocation` резерв, в `DebtFree` ежемесячное ускорение. |
| Договор и карта | Из массива `fields` разворачиваются четыре общих суммы и три суммы карты. В `Schedule` находятся платёж по предложению, расходы на рефинансирование и досрочный взнос. |
| Зарплата | Месячная сумма, удержания, начисление за неполный период, аванс, третья выплата и ручной прогноз. Дата, рабочие дни и перенос окончательного расчёта задаются отдельно. |
| Календарь | `cash` принимает фактическую сумму, включая частичную оплату. Варианты `charges` выделяют три расходные части. `statementInterest` задаёт проценты по выписке, `target` меняет полный план. |
| Бюджет и прогноз | `Limits.amount` задаёт месячный либо годовой лимит для категории или всего бюджета. `Plan` меняет доход и расходы. В симуляторе `values[0]`, `values[3]`, `values[4]` задают сумму решения, будущую стоимость покупки и минимальный остаток. `Stress.once` задаёт разовую трату. |
| Пять калькуляторов | Три накопительных расчёта используют `Savings` с разными наборами параметров. Два долговых расчёта используют `EditDebt` и `Funding`. График с собственными датами вводится построчно, каждая строка имеет четыре суммы. |
| Инструмент | `price` задаёт цену единицы при открытии, покупке, продаже и оценке. При выплате это сумма после удержаний. `accrued` задаёт НКД на облигацию. Комиссия и налог вводятся отдельно. |
| Capture | `r.amount` задаёт сумму записи, `payment.amount` сумму одного взноса. В динамическом редакторе 27 денежных ключей. `debt` и `principal` исходного документа показаны для сверки. Парсер переносит сумму из `fields.amount` в `r.amount`. `net` является признаком выплаты после налогов. |
| Решения Signature | Денежные подписи `Field` включают варианты строк источника средств, защиту остатка, перенаправление платежа, тарифы и пополнение портфеля. Решение о формате зависит от символа ₽ в подписи. При переименовании нужна сверка. |

## Точность и исключения

- `MoneyInput` получает целые копейки. При отправке формы `readRubleInput` разбирает сгруппированную строку. `RubleField` передаёт управляемой форме десятичную строку без группировки и признак корректности. Контрольные отображения — `1.000`, `10.000`, `100.000`, `1.000.000,50`. Валюта может указываться в подписи.
- Десятичный минус доступен у результата инвестиции в Capture и в черновике суммы счёта Capture. Проведение отрицательного начального остатка ограничено правилами журнала. По расходам и уменьшению баланса направление задаёт вид операции.
- Ставки, доли, проценты, сроки, числа месяца, рабочие дни, периодичность, номера страниц, масштаб, яркость, прогресс и показатели квестов используют свои единицы. В частности, `rate`, `fullCost`, `cashRate`, `purchaseRate`, `feePercent`, `pricePercent` и ставки сравнения не являются суммами. Поля процентов по выписке в рублях включены в реестр.
- Количество инструмента, лоты, размер лота, `openingUnits`, `tradeUnits`, `qty`, курс `fx` и код валюты требуют отдельного ввода. Количество и курс могут содержать до восьми знаков после запятой с ограничениями класса инструмента. У импортированных цен `price` и `averageCost` с 3–12 дробными знаками Capture сохраняет исходную точность без округления до копейки. Это отдельная ветвь тех же ключей.
- Исходные текстовые документы, распознанные строки, заметки и комментарии могут содержать суммы внутри текста. Группировка применяется к редактируемому денежному значению после разбора. Списки, отчёты и графики не являются редакторами.

## Что проверяют интерактивные сценарии

Ниже приведено содержание тестов. Результат выполнения зависит от конкретного запуска, браузера и контрольной точки сборки.

| Проверка | Источник |
|---|---|
| Вставка с символом валюты, знак, дробная часть, вырезание и замена в середине | [MoneyInput.test.ts](../../src/ui/MoneyInput.test.ts), [appearance.test.ts](../../src/signature/appearance.test.ts) проверяют функции без браузера |
| Курсор, Backspace, выделение, вставка, сумма и ручные накопления цели | [owner-signature058.spec.ts](../../e2e/owner-signature058.spec.ts) |
| Сумма открытия, сохранение при синхронизации, возврат после разблокировки | [owner-gesture.spec.ts](../../e2e/owner-gesture.spec.ts) |
| Счёт, аванс и оклад, регулярный расход, календарь и частичное подтверждение | [owner-forms058.spec.ts](../../e2e/owner-forms058.spec.ts), [owner-events.spec.ts](../../e2e/owner-events.spec.ts) |
| Лимиты и ввод калькулятора, восстановление черновика | [owner-budget-completion.spec.ts](../../e2e/owner-budget-completion.spec.ts), [owner-drafts.spec.ts](../../e2e/owner-drafts.spec.ts) |
| Изменение суммы в графике Capture, цена, НКД, комиссия, выплата, налог и продажа | [owner-investment-completion.spec.ts](../../e2e/owner-investment-completion.spec.ts) |

На физическом iPhone по [сценарию приёмки](DEVICE.md) дополнительно проверить локальную клавиатуру с запятой, вставку из заметок, выделение и удаление в середине, положение курсора, возврат из фона, отправку формы и восстановление суммы после повторного входа. Для расчётов использовать синтетические данные.

## Контрольная опись

<!-- money:start -->
109 денежных параметров в 11 файлах форм. В JSX найдено 19 RubleField, 14 MoneyInput и 115 нативных полей ввода.

| Файл в src | Форма | Через какой компонент | Полей | Имена и привязки |
|---|---|---|---:|---|
| capture/Capture.tsx | rowEditor | CaptureAmount→RubleField | 2 | `r.amount`, `payment.amount` |
| capture/Capture.tsx | rowEditor | RubleField | 27 | `before`, `fullCostAmount`, `advanceAmount`, `withheld`, `cashLimit`, `payment`, `interest`, `limit`, `availableCredit`, `available`, `ownFunds`, `blocked`, `payoff`, `minPayment`, `initialPrincipal`, `settlementAmount`, `usedLimit`, `graceAmount`, `fee`, `price`, `averageCost`, `nominal`, `accruedInterest`, `coupon`, `amortization`, `result`, `bookValue` |
| signature/Decisions.tsx | Rows | Field→RubleField | 4 | `Оценка, ₽`, `Доступный остаток, ₽`, `Сумма, ₽`, `Оставить, ₽` |
| signature/Decisions.tsx | Access | Field→RubleField | 1 | `Сумма покупки, ₽` |
| signature/Decisions.tsx | Redirect | Field→RubleField | 3 | `После погашения в месяц, ₽`, `Осталось до цели, ₽`, `Не хватает в резерве, ₽` |
| signature/Decisions.tsx | Debit | Field→RubleField | 1 | `Сумма платежа, ₽` |
| signature/Decisions.tsx | SwitchPlan | Field→RubleField | 4 | `Оборот в месяц, ₽`, `Текущая плата в месяц, ₽`, `Новая плата в месяц, ₽`, `Расходы на переход, ₽` |
| signature/Decisions.tsx | TopUp | Field→RubleField | 1 | `Пополнение, ₽` |
| ui/BudgetDashboard.tsx | Limits | RubleField | 1 | `amount` |
| ui/Calculators.tsx | Savings | cash→RubleField | 4 | `initial`, `target`, `deposit`, `alternate` |
| ui/Calculators.tsx | EditDebt | cash→RubleField | 7 | `d.balance`, `d.accrued`, `d.payment`, `r.principal`, `r.interest`, `r.fee`, `r.fine` |
| ui/Calculators.tsx | Funding | cash→RubleField | 4 | `amount`, `fee`, `fine`, `other` |
| ui/Contract.tsx | ContractFields | MoneyInput | 7 | `original`, `initialInterest`, `insurance`, `fees`, `usedLimit`, `ownFunds`, `spendable` |
| ui/Contract.tsx | Schedule | RubleField | 3 | `payment`, `fees`, `extra` |
| ui/DebtFree.tsx | DebtFree | RubleField | 1 | `raw` |
| ui/EventCalendar.tsx | EventEditor | MoneyInput | 6 | `cash`, `interest`, `fee`, `fine`, `statementInterest`, `target` |
| ui/Finance.tsx | Finance | cash→MoneyInput | 13 | `opening`, `available`, `cardLimit`, `graceAmount`, `payment`, `amount`, `bookValue`, `interest`, `fee`, `fine`, `target`, `saved`, `limit` |
| ui/Finance.tsx | projection | RubleField | 2 | `once`, `extra` |
| ui/Finance.tsx | GoalCheck | RubleField | 1 | `raw` |
| ui/Finance.tsx | Allocation | RubleField | 1 | `raw` |
| ui/Instrument.tsx | Card | RubleField | 2 | `price`, `accrued` |
| ui/Instrument.tsx | Card | MoneyInput | 2 | `fee`, `tax` |
| ui/Payroll.tsx | Payroll | MoneyInput | 6 | `salary`, `withheld`, `accrued`, `advance`, `third`, `override` |
| ui/Plan.tsx | Plan | RubleField | 2 | `income`, `expenses` |
| ui/Plan.tsx | Decisions | RubleField | 3 | `values[0]`, `values[3]`, `values[4]` |
| ui/Plan.tsx | Stress | RubleField | 1 | `once` |

### Проверенные ветви выбора полей

| Источник | Варианты |
|---|---|
| Capture.labels | `employer`, `debt`, `amount`, `termYears`, `calculated`, `resultPercent`, `couponPercent`, `isin`, `externalId`, `status`, `payDay`, `advanceDay`, `weekendShift`, `net`, `currencySource`, `inferredDate`, `table`, `inferredYear`, `fundedMonth`, `rate`, `fullCost`, `principal`, `goalDate`, `interval`, `debtType`, `accountType`, `issued`, `purchaseRate`, `cashRate`, `graceStart`, `graceDays`, `graceEnd`, `dueDate`, `dueDay`, `termMonths`, `category`, `incomeType`, `monthly`, `targetMonth`, `monthDay`, `from`, `to`, `early`, `feePercent`, `ticker`, `quantity`, `assetClass`, `pricePercent`, `lots`, `lotSize`, `maturity`, `offerDate`, `broker`, `issue`, `bank`, `last4`, `contract` |
| Finance.entryFields | `income`, `expense`, `payment`, `borrow`, `accrue`, `refund`, `add`, `subtract`, `transfer`, `value`, `buy`, `sell` |

### Нативные элементы и дополнительные вызовы

| Файл в src | input и textarea | Текст, числа и динамические поля для проверки |
|---|---:|---|
| capture/Capture.tsx | 9 | `text.r.title`, `text.r.title`, `dynamic.r.fields[key]\|\|""`, `textarea.text` |
| capture/files.tsx | 4 | `textarea.d.text\|\|""`, `textarea.d.text` |
| signature/Decisions.tsx | 2 | `dynamic.value [dynamic]`, `text.r.extra`, `Field(other).Дата доступности`, `Field(other).Целевая доля, %`, `Field(other).Дата оплаты`, `Field(other).Период, мес.`, `Field(other).Текущая комиссия, %`, `Field(other).Новая комиссия, %`, `Field(other).Период, мес.` |
| signature/Feedback.tsx | 2 | `textarea.text` |
| signature/GoalScene.tsx | 3 | — |
| signature/MobileAcceptance.tsx | 3 | `textarea.actual`, `textarea.issue` |
| signature/Signature.tsx | 7 | — |
| signature/Timeline.tsx | 2 | — |
| ui/BudgetDashboard.tsx | 3 | `text.category` |
| ui/Calculators.tsx | 8 | `text.value [decimal]`, `number.months`, `rate().rateA`, `rate().rateB`, `number.replace`, `text.d.name`, `rate().d.rate`, `number.d.term`, `rate().alt` |
| ui/Contract.tsx | 2 | `contract(date).issued`, `contract(rate).fullCost`, `contract(date).changed`, `contract(date).holidayUntil`, `contract(text).refinanced`, `contract(text).policy`, `contract(date).statementStart`, `contract(date).statementEnd`, `contract(date).paymentStart`, `contract(date).graceStart`, `contract(days).graceDays`, `contract(rate).purchaseRate`, `contract(rate).cashRate`, `contract(text).cashTerms`, `contract(text).exclusions`, `dynamic.key [dynamic]`, `number.months` |
| ui/Daily.tsx | 1 | — |
| ui/DebtFree.tsx | 1 | — |
| ui/EventCalendar.tsx | 4 | — |
| ui/EventFields.tsx | 1 | `text.customDates` |
| ui/Finance.tsx | 14 | `type.name`, `text.name [decimal]`, `field().name`, `field().date`, `text.openingUnits [decimal]`, `cash(%).rate`, `field().graceEnd`, `field().termsDate`, `field().due`, `field().term`, `field().date`, `text.tradeUnits [decimal]`, `text.category`, `field().note`, `field().name`, `field().due`, `text.category`, `number.selectedPage+1` |
| ui/Home.tsx | 1 | — |
| ui/Instrument.tsx | 8 | `text.name`, `text.symbol`, `text.qty [decimal]`, `text.source`, `text.currency`, `text.fx [decimal]` |
| ui/Liquidity.tsx | 1 | — |
| ui/MoneyInput.tsx | 1 | `text.display(initial) [decimal]` |
| ui/Payroll.tsx | 11 | `text.employer`, `number.worked`, `number.norm`, `number.settlement`, `number.advanceDay`, `number.thirdDay` |
| ui/Personal.tsx | 9 | — |
| ui/Plan.tsx | 3 | `text.values[i] [dynamic]`, `text.loss [numeric]`, `text.growth [numeric]` |
| ui/QuestBoard.tsx | 1 | `number.value` |
| ui/QuestForm.tsx | 14 | `text.kpi`, `number.reviewDays`, `text.unit`, `number.baseline`, `number.target`, `number.actual`, `number.priority`, `text.kind`, `number.xp`, `text.milestones` |
<!-- money:end -->

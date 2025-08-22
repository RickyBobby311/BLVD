let counts = { card: 1, comp: 1, expense: 1 };

function addItem(type) {
  if (counts[type] >= 5) return alert('Max 5 items');
  counts[type]++;
  const container = document.getElementById(`${type}-items`);
  const newRow = document.createElement('div');
  newRow.className = 'input-group mb-1';
  newRow.innerHTML = `
    <input type="number" name="${type}_amount_${counts[type]}" min="0" class="form-control ${type}-amount" placeholder="Износ" oninput="calculateDifference()">
    <input type="text" name="${type}_desc_${counts[type]}" class="form-control" placeholder="Опис (опционално)">
  `;
  container.appendChild(newRow);
}

function calculateDifference() {
  const posSales = parseInt(document.getElementById('pos_sales').value || 0);
  const actualCash = parseInt(document.getElementById('actual_cash').value || 0);

  const cardAmounts = Array.from(document.querySelectorAll('.card-amount')).reduce((sum, input) => sum + parseInt(input.value || 0), 0);
  const compAmounts = Array.from(document.querySelectorAll('.comp-amount')).reduce((sum, input) => sum + parseInt(input.value || 0), 0);
  const expenseAmounts = Array.from(document.querySelectorAll('.expense-amount')).reduce((sum, input) => sum + parseInt(input.value || 0), 0);

  const deductions = cardAmounts + compAmounts + expenseAmounts;
  const expectedCash = posSales - deductions;
  const difference = actualCash - expectedCash;

  const display = document.getElementById('difference-display');
  const valueSpan = document.getElementById('difference-value');
  display.style.display = 'block';

  valueSpan.textContent = difference;
  if (difference < 0) {
    display.classList.remove('alert-success', 'alert-secondary');
    display.classList.add('alert-danger');
    valueSpan.textContent += ' (Минус)';
  } else if (difference > 0) {
    display.classList.remove('alert-danger', 'alert-secondary');
    display.classList.add('alert-success');
    valueSpan.textContent += ' (Плус)';
  } else {
    display.classList.remove('alert-danger', 'alert-success');
    display.classList.add('alert-secondary');
    valueSpan.textContent += ' (OK)';
  }
}
(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const workspace = $('.workspace');
  const filterForm = $('#filters');
  const fields = filterForm.elements;
  const dialog = $('#reservation-detail');
  const reviewForm = $('#review-form');
  const decision = $('#decision');
  const staffNote = $('#staff-note');
  const saveButton = $('#save-review');
  const csrf = $('meta[name="csrf-token"]').content;
  const statusLabels = Object.fromEntries(
    $$('.filter-status [data-status]').map(button => [button.dataset.status, button.textContent.trim()])
  );
  const serviceLabels = Object.fromEntries([...fields.kind.options].map(option => [option.value, option.text]));
  const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const timestampFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' });
  const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  const number = new Intl.NumberFormat('en-US');
  let status = '';
  let page = 1;
  let listRequest;
  let detailRequest;
  let searchTimer;
  let toastTimer;
  let activeId;
  let loadedReservation;
  let detailOpener;
  let saving = false;

  const formatDate = value => dateFormat.format(new Date(value + 'T00:00:00Z'));
  const formatTimestamp = value => timestampFormat.format(new Date(value));
  const party = reservation => reservation.guests + ' guest' + (reservation.guests === 1 ? '' : 's');
  const bookingName = reservation => reservation.room_name || reservation.treatment_name || 'The Palm Room';
  const recordPath = id => workspace.dataset.endpoint + '/' + encodeURIComponent(id);

  async function requestJSON(url, options) {
    const response = await fetch(url, options);
    if (response.status === 401) {
      window.location.assign(workspace.dataset.signIn);
      throw new Error('Your session ended. Sign in again.');
    }
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      const error = new Error(data?.error || 'The request could not be completed. Try again.');
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function filterParams() {
    const params = new URLSearchParams();
    for (const [name, value] of new FormData(filterForm)) {
      if (value.trim()) params.set(name, value.trim());
    }
    if (status) params.set('status', status);
    return params;
  }

  function updateControls() {
    $$('[data-status]').forEach(button => button.setAttribute('aria-pressed', button.dataset.status === status));
    $$('.filter-status [data-status="closed"]').forEach(button => { button.hidden = status !== 'closed'; });
    $$('[data-shortcut]').forEach(button => button.setAttribute('aria-pressed', !fields.kind.value && button.dataset.shortcut === status));
    $$('[data-service]').forEach(button => button.setAttribute('aria-pressed', button.dataset.service === fields.kind.value));
  }

  function labelBadge(element, value) {
    element.dataset.badge = value;
    element.textContent = statusLabels[value];
  }

  function renderRow(reservation) {
    const row = $('#reservation-row').content.firstElementChild.cloneNode(true);
    const show = (selector, value) => { $(selector, row).textContent = value; };
    show('.guest-avatar', reservation.name.trim().split(/\s+/).slice(0, 2).map(word => [...word][0]).join('').toLocaleUpperCase());
    show('.guest-name', reservation.name);
    show('.guest-email', reservation.email);
    show('.booking-name', bookingName(reservation));
    show('.booking-meta', serviceLabels[reservation.kind] + ' · ' + party(reservation));
    show('.booking-date', formatDate(reservation.service_date));
    show('.date-meta', reservation.time || (reservation.nights + (reservation.nights === 1 ? ' night' : ' nights')));
    labelBadge($('.badge', row), reservation.status);
    const review = $('.review-button', row);
    review.dataset.reservation = reservation.id;
    review.setAttribute('aria-label', 'Review reservation for ' + reservation.name);
    return row;
  }

  function queueState(title, copy, clear = false) {
    $('#reservation-table').hidden = true;
    $('#queue-state').hidden = false;
    $('#state-title').textContent = title;
    $('#state-copy').textContent = copy;
    $('#clear-filters').hidden = !clear;
  }

  function renderQueue(data, filtered) {
    const counts = data.counts;
    const all = Object.values(counts).reduce((sum, count) => sum + count, 0);
    const totals = { ...counts, '': all, closed: counts.declined + counts.cancelled };
    $$('.metric').forEach(button => { $('.metric-value', button).textContent = number.format(totals[button.dataset.status]); });
    $('#pending-count').textContent = number.format(counts.request_received);
    $('#pending-count').hidden = counts.request_received === 0;
    $('#result-tag').hidden = false;
    $('#result-tag').textContent = number.format(data.total) + (data.total === 1 ? ' request' : ' requests');

    if (data.reservations.length) {
      const focusedId = document.activeElement?.dataset.reservation;
      const rows = data.reservations.map(renderRow);
      $('#reservation-rows').replaceChildren(...rows);
      $('#queue-state').hidden = true;
      $('#reservation-table').hidden = false;
      if (focusedId) {
        const review = rows.map(row => $('.review-button', row)).find(button => button.dataset.reservation === focusedId);
        (review || $('#queue-title')).focus({ preventScroll: true });
      }
    } else {
      queueState(
        filtered ? 'No matching requests' : 'No reservations yet',
        filtered ? 'Try another search or adjust the filters.' : 'Guest requests will appear here as they come in.',
        filtered
      );
    }

    page = data.page;
    const first = (page - 1) * data.page_size + 1;
    const last = first + data.reservations.length - 1;
    $('#result-count').textContent = data.total
      ? 'Showing ' + number.format(first) + '–' + number.format(last) + ' of ' + $('#result-tag').textContent
      : '0 requests';
    $('#page-position').textContent = number.format(page) + ' / ' + number.format(data.pages);
    $('#previous').disabled = page <= 1;
    $('#next').disabled = page >= data.pages;
  }

  async function loadQueue() {
    clearTimeout(searchTimer);
    listRequest?.abort();
    const controller = new AbortController();
    listRequest = controller;
    const params = filterParams();
    const filtered = ['kind', 'status', 'q', 'from', 'to'].some(name => params.has(name));
    $('#export').href = workspace.dataset.export + '?' + params;
    params.set('page', page);
    updateControls();
    $('#results').setAttribute('aria-busy', 'true');
    $('#list-error').hidden = true;

    try {
      const data = await requestJSON(workspace.dataset.endpoint + '?' + params, { signal: controller.signal });
      if (listRequest === controller) renderQueue(data, filtered);
    } catch (error) {
      if (controller.signal.aborted) return;
      queueState('Reservations unavailable', 'Refresh to try again.');
      $('#list-error').textContent = error.message;
      $('#list-error').hidden = false;
      $('#result-tag').hidden = true;
      $('#result-count').textContent = 'Results unavailable';
      $('#page-position').textContent = '— / —';
      $('#previous').disabled = true;
      $('#next').disabled = true;
    } finally {
      if (listRequest === controller) $('#results').setAttribute('aria-busy', 'false');
    }
  }

  function startFromFirstPage() {
    page = 1;
    loadQueue();
  }

  $$('[data-status], [data-shortcut], [data-service]').forEach(button => {
    button.addEventListener('click', () => {
      if (button.hasAttribute('data-shortcut')) fields.kind.value = '';
      if (button.hasAttribute('data-service')) {
        fields.kind.value = fields.kind.value === button.dataset.service ? '' : button.dataset.service;
        status = '';
      } else {
        status = button.dataset.status ?? button.dataset.shortcut;
      }
      startFromFirstPage();
    });
  });
  filterForm.addEventListener('submit', event => {
    event.preventDefault();
    startFromFirstPage();
  });
  filterForm.addEventListener('change', event => {
    if (event.target !== fields.q) startFromFirstPage();
  });
  fields.q.addEventListener('input', () => {
    clearTimeout(searchTimer);
    listRequest?.abort();
    searchTimer = setTimeout(startFromFirstPage, 230);
  });
  $('#date-toggle').addEventListener('click', event => {
    const expanded = event.currentTarget.getAttribute('aria-expanded') === 'true';
    event.currentTarget.setAttribute('aria-expanded', !expanded);
    $('#date-fields').hidden = expanded;
  });
  $('#clear-dates').addEventListener('click', () => {
    fields.from.value = '';
    fields.to.value = '';
    startFromFirstPage();
  });
  $('#clear-filters').addEventListener('click', () => {
    filterForm.reset();
    status = '';
    fields.q.focus();
    startFromFirstPage();
  });
  $('#refresh').addEventListener('click', loadQueue);
  $('#previous').addEventListener('click', () => { page -= 1; loadQueue(); });
  $('#next').addEventListener('click', () => { page += 1; loadQueue(); });

  function detailField(label, value, wide = false) {
    const group = document.createElement('div');
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = label;
    if (value instanceof HTMLElement) description.append(value);
    else description.textContent = value;
    group.classList.toggle('wide', wide);
    group.append(term, description);
    return group;
  }

  function timelineEvent(title, iso) {
    const item = document.createElement('li');
    const time = document.createElement('time');
    time.dateTime = iso;
    time.textContent = formatTimestamp(iso);
    item.append(title, time);
    return item;
  }

  function renderDetail({ reservation, activity }) {
    loadedReservation = reservation;
    $('#detail-reference').textContent = 'Reference #' + reservation.id;
    $('#detail-title').textContent = reservation.name;
    $('#booking-heading').textContent = bookingName(reservation);
    $('#booking-description').textContent = serviceLabels[reservation.kind] + ' · ' + party(reservation);
    labelBadge($('#detail-badge'), reservation.status);

    const email = document.createElement('a');
    email.href = 'mailto:' + encodeURIComponent(reservation.email).replace('%40', '@');
    email.textContent = reservation.email;
    const details = [
      detailField('Guest email', email),
      detailField('Received', formatTimestamp(reservation.created_at)),
      detailField(reservation.kind === 'room' ? 'Check-in' : 'Service date', formatDate(reservation.service_date)),
    ];
    if (reservation.kind === 'room') {
      details.push(detailField('Check-out', formatDate(reservation.checkout)), detailField('Nights', reservation.nights));
    } else {
      details.push(detailField('Time', reservation.time));
    }
    if (reservation.estimated_total != null) details.push(detailField('Estimated total (USD)', currency.format(reservation.estimated_total)));
    if (reservation.seating) details.push(detailField('Seating preference', reservation.seating));
    if (reservation.requests) details.push(detailField('Guest requests', reservation.requests, true));
    $('#detail-fields').replaceChildren(...details);

    decision.replaceChildren(...[reservation.status, ...reservation.transitions].map(value =>
      new Option(value === 'request_received' && value !== reservation.status ? 'Reopen for review' : statusLabels[value], value)
    ));
    staffNote.value = reservation.note;
    $('#activity-list').replaceChildren(
      ...activity.map(event => timelineEvent(
        event.previous_status === event.new_status
          ? 'Internal note updated'
          : statusLabels[event.previous_status] + ' → ' + statusLabels[event.new_status] + (event.note_changed ? ' · Internal note updated' : ''),
        event.created_at
      )),
      timelineEvent('Request received', reservation.created_at)
    );
    $('#detail-content').hidden = false;
    updateReview();
  }

  function updateReview() {
    $('#note-count').textContent = staffNote.value.length + ' / 2,000';
    saveButton.disabled = !loadedReservation || saving || (
      decision.value === loadedReservation.status && staffNote.value.trim() === loadedReservation.note
    );
  }

  function detailFeedback(message, error = false, reload = false) {
    $('#detail-message').textContent = error ? '' : message;
    $('#detail-error').textContent = error ? message : '';
    $('#detail-error').hidden = !error;
    $('#reload-detail').hidden = !reload;
  }

  async function loadDetail() {
    detailRequest?.abort();
    const controller = new AbortController();
    detailRequest = controller;
    loadedReservation = null;
    $('#detail-content').hidden = true;
    detailFeedback('Loading reservation…');
    try {
      const data = await requestJSON(recordPath(activeId), { signal: controller.signal });
      if (controller.signal.aborted) return;
      renderDetail(data);
      detailFeedback('');
    } catch (error) {
      if (!controller.signal.aborted) detailFeedback(error.message, true, true);
    }
  }

  $('#reservation-rows').addEventListener('click', event => {
    const button = event.target.closest('[data-reservation]');
    if (!button) return;
    detailOpener = button;
    activeId = button.dataset.reservation;
    $('#detail-reference').textContent = 'Reference #' + activeId;
    $('#detail-title').textContent = 'Reservation details';
    dialog.showModal();
    loadDetail();
  });
  $('#close-detail').addEventListener('click', () => { if (!saving) dialog.close(); });
  $('#reload-detail').addEventListener('click', loadDetail);
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    detailRequest?.abort();
    loadedReservation = null;
    const replacement = $$('[data-reservation]').find(button => button.dataset.reservation === activeId);
    (detailOpener?.isConnected ? detailOpener : replacement || $('#queue-title')).focus({ preventScroll: true });
  });
  reviewForm.addEventListener('input', updateReview);
  reviewForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (saveButton.disabled) return;
    const payload = { status: decision.value, note: staffNote.value, version: loadedReservation.version };
    saving = true;
    $('#review-fields').disabled = true;
    $('#close-detail').disabled = true;
    detailFeedback('Saving changes…');

    try {
      const data = await requestJSON(recordPath(activeId), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify(payload)
      });
      renderDetail(data);
      detailFeedback('Reservation updated.');
      clearTimeout(toastTimer);
      $('#workspace-message').textContent = 'Reservation updated.';
      toastTimer = setTimeout(() => { $('#workspace-message').textContent = ''; }, 4000);
      loadQueue();
    } catch (error) {
      if (error.status === 409) loadedReservation = null;
      detailFeedback(error.message, true, error.status === 409);
    } finally {
      saving = false;
      $('#review-fields').disabled = false;
      $('#close-detail').disabled = false;
      updateReview();
    }
  });

  loadQueue();
})();

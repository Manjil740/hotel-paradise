(() => {
  'use strict';

  const $ = (selector, scope = document) => scope.querySelector(selector);
  const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');

  const money = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0
  });
  const guestLabel = count => count + (Number(count) === 1 ? ' guest' : ' guests');

  const rooms = Object.fromEntries($$('#room-type option').map(option => [
    option.value, { rate: Number(option.dataset.rate), capacity: Number(option.dataset.capacity) }
  ]));
  const roomsByRate = Object.entries(rooms).sort(([, first], [, second]) => first.rate - second.rate);

  const treatments = {
    ritual: 'Island Restoration',
    massage: 'Ocean Stone Massage',
    facial: 'Botanical Radiance Facial'
  };

  const touched = new WeakSet();
  const roomForm = $('#room-form');
  const diningForm = $('#dining-form');
  const spaForm = $('#spa-form');
  const dateInputs = $$('input[type="date"]');
  const stayForms = [$('#quick-room-form'), roomForm];

  const fieldOf = (form, name) => form?.elements.namedItem(name);
  const valueOf = (form, name) => fieldOf(form, name)?.value.trim() || '';

  // Build dates from local calendar parts; UTC conversion would shift some guests' dates.
  function today() {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  }

  function addDays(date, days) {
    return new Date(
      date.getFullYear(),
      date.getMonth(),
      date.getDate() + days
    );
  }

  function dateKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function parseDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;

    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day);

    return date.getFullYear() === year &&
      date.getMonth() === month - 1 &&
      date.getDate() === day
      ? date
      : null;
  }

  function nightCount(start, end) {
    const ordinal = date =>
      Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;

    return ordinal(end) - ordinal(start);
  }

  function readableDate(value) {
    const date = parseDate(value);

    return date
      ? date.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric'
        })
      : value;
  }

  function refreshDates() {
    const minimum = dateKey(today());

    dateInputs.forEach(field => {
      field.min = minimum;
    });

    stayForms.forEach(form => {
      const checkout = fieldOf(form, 'checkout');
      const checkin = parseDate(valueOf(form, 'checkin'));

      if (checkout) {
        checkout.min = dateKey(
          addDays(checkin && checkin >= today() ? checkin : today(), 1)
        );
      }
    });
  }

  dateInputs.forEach(field => {
    if (!field.value) {
      field.value = dateKey(
        addDays(today(), field.name === 'checkout' ? 3 : 1)
      );
    }

    field.addEventListener('focus', refreshDates);
  });

  refreshDates();

  // Theme is the only preference saved. Personal reservation details stay in the form.
  const themeToggle = $('#theme-toggle');

  function setTheme(theme) {
    document.documentElement.dataset.theme = theme;

    const nextLabel = theme === 'dark' ? 'Light mode' : 'Dark mode';

    themeToggle?.setAttribute(
      'aria-label',
      `Switch to ${nextLabel.toLowerCase()}`
    );
    themeToggle?.setAttribute('aria-pressed', String(theme === 'light'));

    if ($('#theme-label')) {
      $('#theme-label').textContent = nextLabel;
    }
  }

  let savedTheme;

  try {
    savedTheme = localStorage.getItem('paradise-theme');
  } catch {
    // Storage is optional.
  }

  setTheme(savedTheme === 'light' ? 'light' : 'dark');

  themeToggle?.addEventListener('click', () => {
    const nextTheme =
      document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';

    setTheme(nextTheme);

    try {
      localStorage.setItem('paradise-theme', nextTheme);
    } catch {
      // Private browsing remains usable.
    }
  });

  // Responsive navigation.
  const menuToggle = $('#menu-toggle');
  const navLinks = $('#nav-links');

  function closeNavigation() {
    menuToggle?.setAttribute('aria-expanded', 'false');
    navLinks?.classList.remove('is-open');
  }

  menuToggle?.addEventListener('click', () => {
    const open = menuToggle.getAttribute('aria-expanded') !== 'true';

    menuToggle.setAttribute('aria-expanded', String(open));
    navLinks?.classList.toggle('is-open', open);
  });

  navLinks?.addEventListener('click', event => {
    if (event.target.closest('a')) closeNavigation();
  });

  document.addEventListener('click', event => {
    if (
      !navLinks?.contains(event.target) &&
      !menuToggle?.contains(event.target)
    ) {
      closeNavigation();
    }
  });

  document.addEventListener('keydown', event => {
    if (
      event.key === 'Escape' &&
      menuToggle?.getAttribute('aria-expanded') === 'true'
    ) {
      closeNavigation();
      menuToggle.focus();
    }
  });

  const header = $('#site-header');
  const updateHeader = () =>
    header?.classList.toggle('scrolled', window.scrollY > 24);

  window.addEventListener('scroll', updateHeader, { passive: true });
  updateHeader();

  // Shared accessible tabs for quick booking and food categories.
  $$('[data-tab-group]').forEach(group => {
    const tabs = $$('[role="tab"]', group);

    function selectTab(tab, focus = false) {
      tabs.forEach(item => {
        const selected = item === tab;

        item.setAttribute('aria-selected', String(selected));
        item.tabIndex = selected ? 0 : -1;

        const panel = document.getElementById(
          item.getAttribute('aria-controls')
        );

        if (!panel) return;

        panel.hidden = !selected;
        panel.classList.remove('is-entering');

        if (selected && !motion.matches) {
          requestAnimationFrame(() => {
            if (!panel.hidden) panel.classList.add('is-entering');
          });
        }
      });

      if (focus) tab.focus();
    }

    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => selectTab(tab));

      tab.addEventListener('keydown', event => {
        let next = index;

        if (event.key === 'ArrowRight') {
          next = (index + 1) % tabs.length;
        } else if (event.key === 'ArrowLeft') {
          next = (index - 1 + tabs.length) % tabs.length;
        } else if (event.key === 'Home') {
          next = 0;
        } else if (event.key === 'End') {
          next = tabs.length - 1;
        } else {
          return;
        }

        event.preventDefault();
        selectTab(tabs[next], true);
      });
    });

    if (tabs.length) {
      selectTab(
        tabs.find(tab => tab.getAttribute('aria-selected') === 'true') ||
        tabs[0]
      );
    }
  });

  // Native dialogs provide focus containment and Escape behavior.
  const openers = new WeakMap();
  let activeDialog = null;

  function openDialog(dialog, opener = document.activeElement) {
    if (!dialog || dialog.open) return;

    if (activeDialog?.open) activeDialog.close();

    openers.set(dialog, opener);
    activeDialog = dialog;
    dialog.showModal();
    document.body.classList.add('modal-open');
    refreshDates();
  }

  $$('dialog').forEach(dialog => {
    dialog.addEventListener('click', event => {
      const bounds = dialog.getBoundingClientRect();

      const outside =
        event.clientX < bounds.left ||
        event.clientX > bounds.right ||
        event.clientY < bounds.top ||
        event.clientY > bounds.bottom;

      if (event.target === dialog && outside) dialog.close();
    });

    dialog.addEventListener('close', () => {
      if (activeDialog !== dialog) return;

      activeDialog = null;
      document.body.classList.remove('modal-open');

      const opener = openers.get(dialog);
      if (opener?.isConnected) {
        opener.focus({ preventScroll: true });
      }
    });
  });

  $$('[data-close-dialog]').forEach(button => {
    button.addEventListener('click', () => {
      button.closest('dialog')?.close();
    });
  });

  $$('[data-open-dialog]').forEach(button => {
    button.addEventListener('click', () => {
      openDialog(
        document.getElementById(button.dataset.openDialog),
        button
      );
    });
  });

  // Inline validation.
  function showError(field, message) {
    field.setAttribute('aria-invalid', String(Boolean(message)));

    const error = document.getElementById(`${field.id}-error`);
    if (error) error.textContent = message;
  }

  function validateField(field) {
    const value = field.value.trim();
    const form = field.form;
    let message = '';

    if (field.required && !value) {
      message = 'Please complete this field.';
    } else if (field.validity.badInput) {
      message = 'Please enter a valid value.';
    } else if (
      value &&
      field.type === 'email' &&
      field.validity.typeMismatch
    ) {
      message = 'Enter a valid email address.';
    } else if (
      value &&
      field.minLength > 0 &&
      value.length < field.minLength
    ) {
      message = `Use at least ${field.minLength} characters.`;
    } else if (value && field.type === 'date') {
      const date = parseDate(value);

      if (!date) {
        message = 'Choose a valid date.';
      } else if (date < today()) {
        message = 'Choose today or a future date.';
      } else if (field.name === 'checkout') {
        const start = parseDate(valueOf(form, 'checkin'));

        if (start && date <= start) {
          message = 'Check-out must be after check-in.';
        }
      }
    } else if (value && field.name === 'guests') {
      const count = Number(value);
      const room = rooms[valueOf(form, 'room')];
      const maximum = room?.capacity || Number(field.max) || 12;

      if (!Number.isInteger(count) || count < 1 || count > maximum) {
        message = `Choose between 1 and ${maximum} guests${room ? ` for the ${room.name}` : ''}.`;
      }
    } else if (
      value &&
      (field.type === 'time' || field.name === 'time')
    ) {
      const date = parseDate(valueOf(form, 'date'));
      const match = /^(\d{2}):(\d{2})$/.exec(value);

      if (
        !match ||
        Number(match[1]) > 23 ||
        Number(match[2]) > 59
      ) {
        message = 'Choose a valid time.';
      } else if (date) {
        date.setHours(Number(match[1]), Number(match[2]), 0, 0);

        if (date <= new Date()) {
          message = 'Choose a time in the future.';
        }
      }

      if (!message && field.min && value < field.min) {
        message = `Choose a time from ${field.min}.`;
      }

      if (!message && field.max && value > field.max) {
        message = `Choose a time before ${field.max}.`;
      }
    }

    showError(field, message);
    return !message;
  }

  const fieldsIn = form =>
    $$(
      'input:not([type="submit"]):not([type="hidden"]), select, textarea',
      form
    ).filter(field => !field.disabled);

  function clearResult(form) {
    const result =
      $('[data-form-result]', form) ||
      $('#booking-result, #dining-result, #spa-result, #newsletter-status', form);

    if (result) {
      result.textContent = '';
      result.hidden = true;
    }
  }

  function showResult(id, text) {
    const result = document.getElementById(id);

    if (result) {
      result.hidden = false;
      result.textContent = text;
    }
  }

  async function sendJson(endpoint, payload) {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await response.json().catch(() => ({}));

    if (!response.ok || !result.ok) {
      throw new Error(result.error || 'The request could not be saved. Please try again.');
    }

    return result;
  }

  function formPayload(form, kind) {
    const payload = Object.fromEntries(new FormData(form).entries());
    payload.kind = kind;

    if (payload.guests) payload.guests = Number(payload.guests);

    return payload;
  }

  function showFormError(form, error) {
    const result = $('[role="status"]', form);
    if (!result) return;

    result.hidden = false;
    result.textContent = error.message || 'The request could not be saved. Please try again.';
  }

  function validateForm(form) {
    refreshDates();

    const invalid = fieldsIn(form).filter(field => {
      touched.add(field);
      return !validateField(field);
    });

    if (invalid.length) invalid[0].focus();

    return invalid.length === 0;
  }

  function bindForm(form, onValid) {
    if (!form) return;

    fieldsIn(form).forEach(field => {
      field.addEventListener('blur', () => {
        touched.add(field);
        validateField(field);
      });

      ['input', 'change'].forEach(type => {
        field.addEventListener(type, () => {
          clearResult(form);

          if (type === 'change') touched.add(field);

          if (field.type === 'date') refreshDates();

          if (touched.has(field)) validateField(field);

          ['checkout', 'time', 'guests'].forEach(name => {
            const related = fieldOf(form, name);

            if (
              related &&
              related !== field &&
              touched.has(related)
            ) {
              validateField(related);
            }
          });

          if (form === roomForm) updateEstimate();
        });
      });
    });

    form.addEventListener('submit', async event => {
      event.preventDefault();
      clearResult(form);

      if (!validateForm(form)) return;

      const submitButton = $('button[type="submit"]', form);
      const originalLabel = submitButton?.textContent;

      if (submitButton) {
        submitButton.disabled = true;
        submitButton.textContent = 'Sending…';
      }

      try {
        await onValid(form);
      } catch (error) {
        showFormError(form, error);
      } finally {
        if (submitButton) {
          submitButton.disabled = false;
          submitButton.textContent = originalLabel;
        }
      }
    });
  }

  function copyValues(source, target, names) {
    if (!target) return;

    names.forEach(name => {
      if (fieldOf(target, name)) {
        fieldOf(target, name).value = valueOf(source, name);
      }
    });

    clearResult(target);

    fieldsIn(target).forEach(field => {
      touched.delete(field);
      showError(field, '');
    });

    refreshDates();
  }

  function updateEstimate() {
    if (!roomForm || !$('#stay-estimate')) return;

    const room = rooms[valueOf(roomForm, 'room')];
    const start = parseDate(valueOf(roomForm, 'checkin'));
    const end = parseDate(valueOf(roomForm, 'checkout'));
    const nights = start && end ? nightCount(start, end) : 0;

    $('#stay-estimate').textContent = room && nights > 0
      ? `${nights} night${nights === 1 ? '' : 's'} × ${money.format(room.rate)} = ${money.format(nights * room.rate)} · taxes included. Estimated stay; availability is not checked.`
      : 'Select your room and valid dates to see an estimated stay total.';
  }

  // Quick booking routes.
  bindForm($('#quick-room-form'), form => {
    copyValues(form, roomForm, ['checkin', 'checkout', 'guests']);

    const partySize = Number(valueOf(roomForm, 'guests'));
    const currentCapacity = rooms[valueOf(roomForm, 'room')]?.capacity || 0;

    if (partySize > currentCapacity) {
      const available = roomsByRate.find(([, room]) => room.capacity >= partySize);
      if (available) fieldOf(roomForm, 'room').value = available[0];
    }

    updateEstimate();
    openDialog($('#booking-dialog'));
  });

  bindForm($('#quick-dining-form'), form => {
    copyValues(form, diningForm, ['date', 'guests']);

    $('#reserve')?.scrollIntoView({
      behavior: motion.matches ? 'instant' : 'smooth',
      block: 'start'
    });

    fieldOf(diningForm, 'date')?.focus({ preventScroll: true });
  });

  bindForm($('#quick-spa-form'), form => {
    copyValues(form, spaForm, ['date', 'treatment']);
    openDialog($('#spa-dialog'));
  });

  // Requests are persisted by the Flask API; they do not represent confirmed availability.
  bindForm(roomForm, async form => {
    const result = await sendJson('/api/reservations', formPayload(form, 'room'));
    const reservation = result.reservation;

    showResult(
      'booking-result',
      `${result.message} ${reservation.room_name}, ${readableDate(reservation.checkin)}–${readableDate(reservation.checkout)}, ${guestLabel(reservation.guests)}. Estimated total ${money.format(reservation.estimated_total)}, including taxes. Reference #${reservation.id}.`
    );
  });

  bindForm(diningForm, async form => {
    const seating =
      fieldOf(form, 'seating').selectedOptions[0]?.textContent ||
      valueOf(form, 'seating');
    const result = await sendJson('/api/reservations', formPayload(form, 'dining'));

    showResult(
      'dining-result',
      `${result.message} Table for ${valueOf(form, 'guests')} on ${readableDate(valueOf(form, 'date'))} at ${valueOf(form, 'time')}, ${seating.toLowerCase()} seating. Reference #${result.reservation.id}.`
    );
  });

  bindForm(spaForm, async form => {
    const result = await sendJson('/api/reservations', formPayload(form, 'spa'));

    showResult(
      'spa-result',
      `${result.message} ${treatments[valueOf(form, 'treatment')]}, ${readableDate(valueOf(form, 'date'))} at ${valueOf(form, 'time')}, ${guestLabel(result.reservation.guests)}. Reference #${result.reservation.id}.`
    );
  });

  bindForm($('#newsletter-form'), async form => {
    const result = await sendJson('/api/newsletter', {
      email: valueOf(form, 'email')
    });

    showResult('newsletter-status', result.message);
  });

  $$('[data-book-room]').forEach(button => {
    button.addEventListener('click', () => {
      if (!rooms[button.dataset.bookRoom] || !roomForm) return;

      fieldOf(roomForm, 'room').value = button.dataset.bookRoom;

      fieldOf(roomForm, 'guests').value = Math.min(
        Number(valueOf(roomForm, 'guests')) || 2,
        rooms[button.dataset.bookRoom].capacity
      );

      clearResult(roomForm);

      fieldsIn(roomForm).forEach(field => {
        touched.delete(field);
        showError(field, '');
      });

      updateEstimate();
      openDialog($('#booking-dialog'), button);
    });
  });

  $$('[data-spa-treatment]').forEach(button => {
    button.addEventListener('click', () => {
      if (!treatments[button.dataset.spaTreatment] || !spaForm) return;

      fieldOf(spaForm, 'treatment').value = button.dataset.spaTreatment;
      clearResult(spaForm);
      openDialog($('#spa-dialog'), button);
    });
  });

  updateEstimate();

  // Amenities carousel: mouse dragging plus native touch and button navigation.
  const track = $('#amenities-track');

  if (track) {
    const previous = $('#amenities-prev');
    const next = $('#amenities-next');

    function updateTrackButtons() {
      if (previous) {
        previous.disabled = track.scrollLeft <= 2;
      }

      if (next) {
        next.disabled =
          track.scrollLeft + track.clientWidth >= track.scrollWidth - 2;
      }
    }

    const moveTrack = direction => {
      track.scrollBy({
        left: direction * track.clientWidth * 0.8,
        behavior: motion.matches ? 'instant' : 'smooth'
      });
    };

    previous?.addEventListener('click', () => moveTrack(-1));
    next?.addEventListener('click', () => moveTrack(1));

    track.addEventListener('scroll', updateTrackButtons, { passive: true });
    window.addEventListener('resize', updateTrackButtons);

    let drag = null;
    let suppressClick = false;

    track.addEventListener('pointerdown', event => {
      if (
        event.pointerType !== 'mouse' ||
        event.button !== 0 ||
        event.target.closest('button, a, input')
      ) {
        return;
      }

      drag = {
        id: event.pointerId,
        x: event.clientX,
        left: track.scrollLeft,
        moved: false
      };

      suppressClick = false;
    });

    track.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.id) return;

      const delta = event.clientX - drag.x;

      if (Math.abs(delta) > 6 && !drag.moved) {
        drag.moved = true;
        track.setPointerCapture(event.pointerId);
        track.classList.add('is-dragging');
      }

      if (drag.moved) {
        event.preventDefault();
        track.scrollLeft = drag.left - delta;
      }
    });

    const stopDrag = () => {
      if (drag?.moved) {
        suppressClick = true;
        window.setTimeout(() => {
          suppressClick = false;
        }, 0);
      }

      drag = null;
      track.classList.remove('is-dragging');
    };

    track.addEventListener('pointerup', stopDrag);
    track.addEventListener('pointercancel', stopDrag);
    track.addEventListener('lostpointercapture', stopDrag);

    track.addEventListener('pointerleave', () => {
      if (drag && !drag.moved) stopDrag();
    });

    track.addEventListener('dragstart', event => event.preventDefault());

    track.addEventListener('click', event => {
      if (suppressClick) {
        event.preventDefault();
        event.stopPropagation();
      }
    }, true);

    updateTrackButtons();
  }

  const roomFilters = $('#room-filters');
  if (roomFilters) {
    const buttons = $$('[data-room-filter]', roomFilters);
    const cards = $$('[data-room-category]');
    roomFilters.hidden = false;
    buttons.forEach(button => button.addEventListener('click', () => {
      const category = button.dataset.roomFilter;
      let count = 0;
      buttons.forEach(option => option.setAttribute('aria-pressed', option === button));
      cards.forEach(card => {
        card.hidden = Boolean(category) && card.dataset.roomCategory !== category;
        if (!card.hidden) count += 1;
      });
      $('#room-count').textContent = count + (count === 1 ? ' stay' : ' stays');
    }));
  }

  // Gallery lightbox.
  const gallery = $$('[data-gallery]');
  const lightbox = $('#lightbox');
  let galleryIndex = 0;

  function showGalleryImage(index) {
    if (!gallery.length) return;

    galleryIndex = (index + gallery.length) % gallery.length;

    const button = gallery[galleryIndex];
    const original = $('img', button);
    const image = $('#lightbox-image');

    image.src = button.dataset.gallery || original.src;
    image.alt = original?.alt || button.dataset.caption || '';

    $('#lightbox-caption').textContent =
      button.dataset.caption || original?.alt || '';

    $('#lightbox-count').textContent =
      `${galleryIndex + 1} / ${gallery.length}`;
  }

  gallery.forEach((button, index) => {
    button.addEventListener('click', () => {
      showGalleryImage(index);
      openDialog(lightbox, button);
    });
  });

  $('#lightbox-prev')?.addEventListener('click', () => {
    showGalleryImage(galleryIndex - 1);
  });

  $('#lightbox-next')?.addEventListener('click', () => {
    showGalleryImage(galleryIndex + 1);
  });

  lightbox?.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();

      showGalleryImage(
        galleryIndex + (event.key === 'ArrowRight' ? 1 : -1)
      );
    }
  });

  // Testimonials pause on focus, hover, hidden tabs, or reduced motion.
  const slider = $('#testimonials-slider');

  if (slider) {
    const slides = $$('.testimonial-slide', slider);
    const pause = $('#testimonial-pause');

    let index = 0;
    let manuallyPaused = false;
    let hovering = false;
    let timer = null;

    function showSlide(nextIndex, announce = false) {
      if (!slides.length) return;

      index = (nextIndex + slides.length) % slides.length;

      slides.forEach((slide, position) => {
        slide.hidden = position !== index;
      });

      const position = $('#testimonial-position');

      if (position) {
        position.setAttribute('aria-live', announce ? 'polite' : 'off');
        position.textContent = `${index + 1} / ${slides.length}`;
      }
    }

    function syncAutoplay() {
      window.clearInterval(timer);
      timer = null;

      const blocked =
        manuallyPaused ||
        hovering ||
        slider.contains(document.activeElement) ||
        document.hidden ||
        motion.matches;

      if (!blocked && slides.length > 1) {
        timer = window.setInterval(() => {
          showSlide(index + 1);
        }, 6500);
      }

      if (pause) {
        pause.setAttribute(
          'aria-pressed',
          String(manuallyPaused || motion.matches)
        );

        pause.setAttribute(
          'aria-label',
          motion.matches
            ? 'Autoplay disabled by reduced motion preference'
            : manuallyPaused
              ? 'Play testimonials'
              : 'Pause testimonials'
        );

        pause.textContent = motion.matches
          ? 'Motion paused'
          : manuallyPaused
            ? 'Play'
            : 'Pause';

        pause.disabled = motion.matches;
      }
    }

    $('#testimonial-prev')?.addEventListener('click', () => {
      showSlide(index - 1, true);
      syncAutoplay();
    });

    $('#testimonial-next')?.addEventListener('click', () => {
      showSlide(index + 1, true);
      syncAutoplay();
    });

    pause?.addEventListener('click', () => {
      manuallyPaused = !manuallyPaused;
      syncAutoplay();
    });

    slider.addEventListener('mouseenter', () => {
      hovering = true;
      syncAutoplay();
    });

    slider.addEventListener('mouseleave', () => {
      hovering = false;
      syncAutoplay();
    });

    slider.addEventListener('focusin', syncAutoplay);

    slider.addEventListener('focusout', () => {
      window.setTimeout(syncAutoplay, 0);
    });

    document.addEventListener('visibilitychange', syncAutoplay);
    motion.addEventListener('change', syncAutoplay);

    showSlide(0);
    syncAutoplay();
  }

  // Progressive enhancement: content stays visible without IntersectionObserver.
  if ('IntersectionObserver' in window && !motion.matches) {
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.1 });

    $$('[data-reveal]').forEach(element => {
      element.classList.add('will-reveal');
      observer.observe(element);
    });

    motion.addEventListener('change', () => {
      if (motion.matches) {
        observer.disconnect();

        $$('[data-reveal]').forEach(element => {
          element.classList.add('is-visible');
        });
      }
    });
  }

  if ($('#year')) {
    $('#year').textContent = new Date().getFullYear();
  }
})();

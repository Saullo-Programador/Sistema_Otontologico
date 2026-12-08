import { localDateKey } from '../store.js';

function httpError(message, status = 422) {
  return Object.assign(new Error(message), { status });
}

function startOfDay(date) {
  const copy = new Date(date.getTime());
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function endOfDay(date) {
  const copy = new Date(date.getTime());
  copy.setHours(23, 59, 59, 999);
  return copy;
}

function percent(part, total) {
  if (!total) return 0;
  return Math.round((part / total) * 1000) / 10;
}

function money(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function parseRange(query = {}, now = new Date()) {
  const fallbackTo = endOfDay(now);
  const fallbackFrom = startOfDay(new Date(now.getTime() - 29 * 86_400_000));

  const localDate = (value) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
    if (!match) return null;
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  };

  let from = fallbackFrom;
  let to = fallbackTo;

  if (query.from) {
    const dateOnly = localDate(query.from);
    if (dateOnly) {
      from = startOfDay(dateOnly);
    } else {
      const time = Date.parse(query.from);
      if (!Number.isFinite(time)) throw httpError('Data inicial invalida.');
      from = new Date(time);
    }
  }
  if (query.to) {
    const dateOnly = localDate(query.to);
    if (dateOnly) {
      to = endOfDay(dateOnly);
    } else {
      const time = Date.parse(query.to);
      if (!Number.isFinite(time)) throw httpError('Data final invalida.');
      to = new Date(time);
    }
  }
  if (from.getTime() > to.getTime()) throw httpError('A data inicial deve ser anterior a final.');

  const days = Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / 86_400_000) + 1;
  if (days > 366) throw httpError('O periodo do relatorio aceita no maximo 366 dias.');
  return { from, to, days };
}

/**
 * Indicadores da clinica a partir da agenda, dos procedimentos e dos pacientes.
 * Tudo e calculado em memoria sobre o banco local (volume pequeno).
 */
export function createReports({ store, now = () => new Date() }) {
  function summary(query = {}) {
    const current = now();
    const { from, to, days } = parseRange(query, current);
    const fromTime = from.getTime();
    const toTime = to.getTime();

    const appointments = store
      .list('appointments')
      .filter((appointment) => {
        const start = Date.parse(appointment.start);
        return start >= fromTime && start <= toTime;
      });

    const byStatus = {
      agendado: 0,
      confirmado: 0,
      atendido: 0,
      faltou: 0,
      cancelado: 0,
      reagendado: 0,
    };
    for (const appointment of appointments) {
      if (appointment.status in byStatus) byStatus[appointment.status] += 1;
    }

    const attended = byStatus.atendido;
    const noShow = byStatus.faltou;
    const canceled = byStatus.cancelado;
    const scheduled = appointments.filter((a) =>
      ['agendado', 'confirmado', 'reagendado'].includes(a.status),
    ).length;
    const closed = attended + noShow;
    const total = appointments.length;

    const proceduresById = new Map(store.list('procedures').map((p) => [p.id, p]));
    const productionByProcedure = new Map();
    const productionByDentist = new Map();
    let revenue = 0;

    for (const appointment of appointments) {
      if (appointment.status !== 'atendido') continue;
      const procedure = appointment.procedureId ? proceduresById.get(appointment.procedureId) : null;
      const price = money(procedure?.price);
      revenue += price;

      const procedureName = procedure?.name || 'Sem procedimento';
      const proc = productionByProcedure.get(procedureName) || { name: procedureName, count: 0, total: 0 };
      proc.count += 1;
      proc.total = money(proc.total + price);
      productionByProcedure.set(procedureName, proc);

      const dentistName = appointment.dentist || 'Nao informado';
      const dentist = productionByDentist.get(dentistName) || { name: dentistName, count: 0, total: 0 };
      dentist.count += 1;
      dentist.total = money(dentist.total + price);
      productionByDentist.set(dentistName, dentist);
    }

    const series = [];
    const byDay = new Map();
    for (const appointment of appointments) {
      const key = localDateKey(appointment.start);
      const bucket = byDay.get(key) || { total: 0, attended: 0, noShow: 0, canceled: 0 };
      bucket.total += 1;
      if (appointment.status === 'atendido') bucket.attended += 1;
      if (appointment.status === 'faltou') bucket.noShow += 1;
      if (appointment.status === 'cancelado') bucket.canceled += 1;
      byDay.set(key, bucket);
    }
    for (let index = 0; index < days; index += 1) {
      const day = new Date(startOfDay(from).getTime() + index * 86_400_000);
      const key = localDateKey(day);
      const bucket = byDay.get(key) || { total: 0, attended: 0, noShow: 0, canceled: 0 };
      series.push({ date: key, ...bucket });
    }

    const sources = { ia: 0, painel: 0 };
    for (const appointment of appointments) {
      if (appointment.source === 'ia') sources.ia += 1;
      else sources.painel += 1;
    }

    const patients = store.list('patients');
    const newPatients = patients.filter((patient) => {
      const created = Date.parse(patient.createdAt);
      return created >= fromTime && created <= toTime;
    }).length;
    const activePatients = patients.filter((patient) => patient.active !== false).length;

    const waitlist = store.list('waitlist');
    const recalls = store.list('recalls');

    return {
      period: {
        from: from.toISOString(),
        to: to.toISOString(),
        days,
      },
      appointments: {
        total,
        byStatus,
        scheduled,
        attended,
        noShow,
        canceled,
        attendanceRate: percent(attended, closed),
        noShowRate: percent(noShow, closed),
        cancelRate: percent(canceled, total),
      },
      production: {
        revenue: money(revenue),
        averageTicket: attended ? money(revenue / attended) : 0,
        byProcedure: [...productionByProcedure.values()].sort((a, b) => b.total - a.total),
        byDentist: [...productionByDentist.values()].sort((a, b) => b.total - a.total),
      },
      patients: {
        total: patients.length,
        active: activePatients,
        newInPeriod: newPatients,
      },
      sources,
      series,
      waitlist: {
        total: waitlist.length,
        open: waitlist.filter((item) => ['aguardando', 'ofertado'].includes(item.status)).length,
      },
      recalls: {
        total: recalls.length,
        pending: recalls.filter((item) => item.status === 'pendente').length,
      },
    };
  }

  return { summary };
}

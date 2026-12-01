/**
 * CloudPulse Chart.js Wrapper & Manager
 * Pure Vanilla JavaScript ES Module (Uses vendored Chart.js 4.4.x)
 * Built with memory bounds (rolling windows) and adaptive theme styling
 */

import { state } from './state.js';

class ChartManager {
  constructor() {
    this.charts = new Map();
    this.maxPoints = 60; // Rolling window limit to guarantee zero memory leaks
  }

  /**
   * Return theme-adaptive palette colors
   */
  getColors() {
    const isDark = state.get('theme') === 'dark';
    return {
      text: isDark ? '#94a3b8' : '#475569',
      grid: isDark ? 'rgba(30, 41, 59, 0.6)' : 'rgba(226, 232, 240, 0.8)',
      cyan: '#06b6d4',
      blue: '#3b82f6',
      purple: '#a855f7',
      emerald: '#10b981',
      amber: '#f59e0b',
      rose: '#ef4444'
    };
  }

  /**
   * Create or replace a line chart for time-series metrics
   */
  createTimeSeriesChart(canvasId, label, colorHex, unit = '') {
    const canvas = document.getElementById(canvasId);
    if (!canvas || !window.Chart) return null;

    if (this.charts.has(canvasId)) {
      this.charts.get(canvasId).destroy();
    }

    const c = this.getColors();
    const ctx = canvas.getContext('2d');

    const chart = new window.Chart(ctx, {
      type: 'line',
      data: {
        labels: [],
        datasets: [{
          label,
          data: [],
          borderColor: colorHex,
          backgroundColor: `${colorHex}15`,
          borderWidth: 2,
          pointRadius: 1,
          pointHoverRadius: 4,
          tension: 0.25,
          fill: true
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 250 },
        plugins: {
          legend: { display: false },
          tooltip: {
            mode: 'index',
            intersect: false,
            callbacks: {
              label: (item) => ` ${item.dataset.label}: ${item.parsed.y} ${unit}`
            }
          }
        },
        scales: {
          x: {
            grid: { color: c.grid },
            ticks: { color: c.text, maxTicksLimit: 8, font: { size: 10 } }
          },
          y: {
            beginAtZero: true,
            grid: { color: c.grid },
            ticks: { color: c.text, font: { size: 10 } }
          }
        }
      }
    });

    this.charts.set(canvasId, chart);
    return chart;
  }

  /**
   * Create multi-dataset comparison line chart (e.g. Success vs Failure, Instance A vs B)
   */
  createMultiLineChart(canvasId, datasets) {
    const canvas = document.getElementById(canvasId);
    if (!canvas || !window.Chart) return null;

    if (this.charts.has(canvasId)) {
      this.charts.get(canvasId).destroy();
    }

    const c = this.getColors();
    const ctx = canvas.getContext('2d');

    const chart = new window.Chart(ctx, {
      type: 'line',
      data: {
        labels: [],
        datasets: datasets.map(d => ({
          label: d.label,
          data: [],
          borderColor: d.color,
          backgroundColor: `${d.color}15`,
          borderWidth: 2,
          pointRadius: 1,
          tension: 0.25,
          fill: false
        }))
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 250 },
        plugins: {
          legend: {
            display: true,
            labels: { color: c.text, font: { size: 11 }, boxWidth: 12 }
          },
          tooltip: { mode: 'index', intersect: false }
        },
        scales: {
          x: {
            grid: { color: c.grid },
            ticks: { color: c.text, maxTicksLimit: 8, font: { size: 10 } }
          },
          y: {
            beginAtZero: true,
            grid: { color: c.grid },
            ticks: { color: c.text, font: { size: 10 } }
          }
        }
      }
    });

    this.charts.set(canvasId, chart);
    return chart;
  }

  /**
   * Create Load Distribution Doughnut Chart (Section D: backend-a vs backend-b)
   */
  createInstanceDistributionChart(canvasId) {
    const canvas = document.getElementById(canvasId);
    if (!canvas || !window.Chart) return null;

    if (this.charts.has(canvasId)) {
      this.charts.get(canvasId).destroy();
    }

    const c = this.getColors();
    const ctx = canvas.getContext('2d');

    const chart = new window.Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: [],
        datasets: [{
          data: [],
          backgroundColor: [],
          borderColor: 'transparent',
          borderWidth: 2
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '70%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: { color: c.text, font: { size: 12 }, padding: 16 }
          }
        }
      }
    });

    this.charts.set(canvasId, chart);
    return chart;
  }

  /**
   * Update Load Distribution Doughnut Chart dynamically from state.instances entries.
   */
  updateInstanceDistributionChart(canvasId, entries) {
    const chart = this.charts.get(canvasId);
    if (!chart) return;
    chart.data.labels = entries.map((e) => e.label);
    chart.data.datasets[0].data = entries.map((e) => e.count);
    chart.data.datasets[0].backgroundColor = entries.map((e) => e.color);
    chart.update('none');
  }

  /**
   * Create Bar Chart for Cached vs Uncached Response Time Benchmark
   */
  createBenchmarkBarChart(canvasId) {
    const canvas = document.getElementById(canvasId);
    if (!canvas || !window.Chart) return null;

    if (this.charts.has(canvasId)) {
      this.charts.get(canvasId).destroy();
    }

    const c = this.getColors();
    const ctx = canvas.getContext('2d');

    const chart = new window.Chart(ctx, {
      type: 'bar',
      data: {
        labels: ['Cached Query (Redis)', 'Uncached Query (PostgreSQL)'],
        datasets: [{
          label: 'Latency (ms)',
          data: [null, null], // filled only by real benchmark runs
          backgroundColor: [c.emerald, c.amber],
          borderRadius: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (item) => ` ${item.parsed.y} ms`
            }
          }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: c.text, font: { size: 11 } }
          },
          y: {
            beginAtZero: true,
            grid: { color: c.grid },
            ticks: { color: c.text, font: { size: 10 } }
          }
        }
      }
    });

    this.charts.set(canvasId, chart);
    return chart;
  }

  /**
   * Replace a chart's entire series with server-returned points (bounded to maxPoints).
   */
  setSeriesData(canvasId, labels, seriesArrays) {
    const chart = this.charts.get(canvasId);
    if (!chart) return;
    const sliceStart = Math.max(0, labels.length - this.maxPoints);
    chart.data.labels = labels.slice(sliceStart);
    seriesArrays.forEach((arr, idx) => {
      if (chart.data.datasets[idx]) {
        chart.data.datasets[idx].data = arr.slice(sliceStart);
      }
    });
    chart.update('none');
  }

  /**
   * Push a new data point to a time-series chart with bounded rolling memory
   */
  pushPoint(canvasId, timeLabel, value, datasetIndex = 0) {
    const chart = this.charts.get(canvasId);
    if (!chart) return;

    if (datasetIndex === 0) {
      chart.data.labels.push(timeLabel);
      if (chart.data.labels.length > this.maxPoints) {
        chart.data.labels.shift();
      }
    }

    if (chart.data.datasets[datasetIndex]) {
      chart.data.datasets[datasetIndex].data.push(value);
      if (chart.data.datasets[datasetIndex].data.length > this.maxPoints) {
        chart.data.datasets[datasetIndex].data.shift();
      }
    }

    chart.update('none'); // Update without full layout animation for smooth 1s updates
  }

  /**
   * Re-theme all active charts when theme toggles
   */
  updateTheme() {
    const c = this.getColors();
    this.charts.forEach(chart => {
      if (chart.options.scales?.x) {
        chart.options.scales.x.grid.color = c.grid;
        chart.options.scales.x.ticks.color = c.text;
      }
      if (chart.options.scales?.y) {
        chart.options.scales.y.grid.color = c.grid;
        chart.options.scales.y.ticks.color = c.text;
      }
      if (chart.options.plugins?.legend?.labels) {
        chart.options.plugins.legend.labels.color = c.text;
      }
      chart.update();
    });
  }
}

export const charts = new ChartManager();

from analytics.models.metric_snapshot import MetricSnapshot


def compute_live_metrics() -> MetricSnapshot:
    return MetricSnapshot(active_orders=14, conversion_rate=0.94)

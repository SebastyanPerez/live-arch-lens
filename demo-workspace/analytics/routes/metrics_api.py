from analytics.services.metrics_service import compute_live_metrics


class RouterStub:
    def get(self, _path: str):
        def decorator(fn):
            return fn
        return decorator


router = RouterStub()


@router.get("/api/analytics/metrics")
async def get_order_metrics():
    return compute_live_metrics()

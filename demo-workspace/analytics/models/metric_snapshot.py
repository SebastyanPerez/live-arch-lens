class BaseModel:
    def __init__(self, **kwargs):
        self.__dict__.update(kwargs)


class MetricSnapshot(BaseModel):
    active_orders: int
    conversion_rate: float

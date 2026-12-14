class PaymentDto {
  final String paymentId;
  final String status;

  const PaymentDto({required this.paymentId, required this.status});

  factory PaymentDto.fromJson(Map<String, dynamic> json) {
    return PaymentDto(
      paymentId: json['paymentId'] as String,
      status: json['status'] as String,
    );
  }

  Map<String, dynamic> toJson() => {
        'paymentId': paymentId,
        'status': status,
      };
}

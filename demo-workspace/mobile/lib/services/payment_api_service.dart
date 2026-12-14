import 'package:shop_mobile/models/payment_dto.dart';

class PaymentApiService {
  final dynamic http;
  final dynamic dio;
  final String baseUrl = 'https://api.acme.local';

  PaymentApiService({required this.http, required this.dio});

  Future<PaymentDto> confirmPayment(String orderId) async {
    final res = await http.post(Uri.parse('$baseUrl/api/payments/$orderId'));
    return PaymentDto.fromJson(res);
  }

  Future<Map<String, dynamic>> fetchLiveMetrics() async {
    final response = await dio.get('/api/analytics/metrics');
    return response.data as Map<String, dynamic>;
  }
}
